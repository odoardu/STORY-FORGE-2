import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { driveImages } from '../lib/drive-images.mjs';
import { createTeamHandler } from '../lib/team.mjs';

test('Drive outages preserve full-size downloads and the pending upload across a restart', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'forge-drive-'));
  const path = join(dir, 'team.sqlite');
  let outage = true;
  let disconnectAfterUpload = true;
  let reserves = 0;
  let downloads = 0;
  const files = new Map();
  const config = {
    STORYFORGE_DRIVE_FOLDER: 'folder', STORYFORGE_DRIVE_CLIENT_ID: 'client',
    STORYFORGE_DRIVE_CLIENT_SECRET: 'secret', STORYFORGE_DRIVE_REFRESH_TOKEN: 'refresh',
    STORYFORGE_DRIVE_KEY: Buffer.alloc(32, 15).toString('base64')
  };
  const storage = () => driveImages(config, async (url, options) => {
    const request = new URL(url);
    if (request.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'test', expires_in: 3600 });
    if (request.pathname.endsWith('/generateIds')) return Response.json({ ids: ['asset-' + ++reserves] });
    if (outage) return new Response(null, { status: 503 });
    if (request.searchParams.get('uploadType') === 'multipart') {
      const boundary = options.headers['Content-Type'].split('boundary=')[1];
      const prefixEnd = options.body.indexOf('\r\n\r\n');
      const nextPart = options.body.indexOf('\r\n--' + boundary, prefixEnd);
      const metadata = JSON.parse(options.body.subarray(prefixEnd + 4, nextPart));
      assert.deepEqual(metadata.parents, ['folder']);
      if (files.has(metadata.id)) return new Response(null, { status: 409 });
      const mediaStart = options.body.indexOf('\r\n\r\n', nextPart) + 4;
      files.set(metadata.id, options.body.subarray(mediaStart, options.body.indexOf('\r\n--' + boundary, mediaStart)));
      if (disconnectAfterUpload) { disconnectAfterUpload = false; throw Error('Network lost after upload'); }
      return Response.json({ id: metadata.id });
    }
    if (request.searchParams.get('alt') === 'media') {
      downloads++;
      return new Response(files.get(request.pathname.split('/').pop()));
    }
    throw Error('Unexpected Google API request');
  });
  let handler, server, origin;
  async function start() {
    handler = createTeamHandler({ path, storage });
    server = createServer(handler);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = 'http://127.0.0.1:' + server.address().port;
  }
  async function stop() {
    await new Promise(resolve => server.close(resolve));
    handler.close();
  }
  await start();
  t.after(async () => { await stop(); await rm(dir, { recursive: true }); });
  const req = (route, body, cookie) => fetch(origin + '/api/team/' + route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(body !== undefined && { Origin: origin, 'Content-Type': 'application/json' }), ...(cookie && { Cookie: cookie }) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const login = await req('register', { name: 'Lia', avatar: 'color:0', password: 'frase de teste 123' });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jL2sAAAAASUVORK5CYII=', 'base64');
  const project = 'projects/test';
  const version = { name: 'Projeto', expected: null, boards: [{ id: 'feed', name: 'Feed', png: png.toString('base64') }] };
  assert.equal((await req(project + '/version', version, cookie)).status, 200);
  const image = project + '/feed/image';
  assert.equal((await req(image)).status, 401);
  async function checkDownload() {
    const response = await req(image, undefined, cookie);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.equal(response.headers.has('location'), false);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  }
  await checkDownload();
  await assert.rejects(handler.syncDrive(), { status: 502 });
  await stop();
  await start();
  outage = false;
  await assert.rejects(handler.syncDrive(), { status: 502 });
  await handler.syncDrive();
  assert.equal(reserves, 1);
  const db = new DatabaseSync(path);
  try {
    const row = db.prepare('SELECT drive_id, png, sealed, pending_id FROM project_images').get();
    assert.equal(row.drive_id, 'asset-1');
    assert.equal(row.png, null);
    assert.equal(row.pending_id, null);
    assert.equal(files.size, 1);
    assert.equal(files.get('asset-1').includes(png), false);
    // Simulate a project from the older Drive-only storage layout.
    db.exec('UPDATE project_images SET sealed=NULL');
    await checkDownload();
    assert.equal(downloads, 1);
    outage = true;
    await checkDownload();
    assert.equal(downloads, 1);
  } finally { db.close(); }
});
