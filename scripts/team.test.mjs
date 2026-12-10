import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, request as httpRequest } from 'node:http';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createTeamHandler, resetProfilePassword } from '../lib/team.mjs';
import { normalizeTeamUrl } from '../api/team.js';

test('team posts are private, identities are verified, and revisions and mentions survive two sessions', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'storyforge-team-'));
  const path = join(dir, 'team.sqlite');
  const handler = createTeamHandler({ path, setupKey: 'test-setup-key-only' });
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    handler.close();
    await rm(dir, { recursive: true });
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function request(url, data, cookie, requestOrigin = origin) {
    const response = await fetch(origin + '/api/team/' + url, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { ...(data !== undefined && { 'Content-Type': 'application/json', Origin: requestOrigin }), ...(cookie && { Cookie: cookie }) },
      body: data === undefined ? undefined : JSON.stringify(data)
    });
    return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const ownerInput = { name: 'Lia', handle: 'lia', avatar: 'color:0', password: 'frase de teste 123' };
  assert.equal((await request('register', ownerInput)).status, 403);
  const owner = await request('register', { ...ownerInput, code: 'test-setup-key-only' });
  assert.equal(owner.body.current.admin, 1);
  const code = (await request('invites', {}, owner.cookie)).body.code;
  const member = await request('register', { name: 'Rui', handle: 'rui', avatar: 'color:1', password: 'teste123', code });
  assert.equal(member.body.current.admin, 0);
  assert.equal((await request('register', { ...ownerInput, handle: 'novo', code })).status, 403);
  assert.equal((await request('profile/' + owner.body.current.id, ownerInput, member.cookie)).status, 403);
  assert.equal((await request('profile/' + member.body.current.id, { ...ownerInput, name: 'Rui editor', handle: 'rui' }, owner.cookie)).status, 200);
  assert.equal((await request('profile', ownerInput, owner.cookie, 'https://untrusted.example')).status, 403);
  const cover = 'data:image/jpeg;base64,/9j/2Q==';
  const project = { name: 'Campanha', boards: [{ id: 'post-a', name: 'Capa', cover }, { id: 'post-b', name: 'Stories' }] };
  assert.equal((await request('projects/group-a', project, owner.cookie)).status, 200);
  assert.equal((await request('projects/group-a', project, member.cookie)).status, 403);
  assert.equal((await request('projects')).status, 401);
  const [card] = (await request('projects', undefined, member.cookie)).body.projects;
  assert.equal(card.name, project.name);
  assert.equal(card.cover, cover);
  assert.equal(card.boards, undefined);
  assert.deepEqual((await request('projects/group-a', undefined, member.cookie)).body.boards, project.boards);
  const draft = 'projects/new-draft';
  assert.equal((await request(draft + '/draft', { name: 'Novo post' })).status, 401);
  assert.equal((await request(draft + '/draft', { name: 'Novo post' }, owner.cookie)).status, 200);
  assert.equal((await request(draft + '/draft', { name: 'Outro título' }, member.cookie)).status, 200);
  const savedDraft = (await request(draft, undefined, member.cookie)).body;
  assert.equal(savedDraft.owner, owner.body.current.id);
  assert.equal(savedDraft.name, 'Novo post');
  assert.deepEqual(savedDraft.boards, []);
  assert.equal((await request(draft + '/review/comments', { body: 'Podemos começar, @lia?' }, member.cookie)).status, 200);
  const discussion = (await request(draft + '/review', undefined, owner.cookie)).body;
  assert.equal(discussion.comments[0].mentions.lia, owner.body.current.id);
  assert.equal((await request(draft + '/version', { name: savedDraft.name, expected: savedDraft.updated, boards: [] }, owner.cookie)).status, 200);
  assert.deepEqual((await request(draft + '/review', undefined, owner.cookie)).body.comments, discussion.comments);
  assert.equal((await request(draft + '/archive', {}, owner.cookie)).status, 200);
  assert.equal((await request(draft + '/draft', { name: savedDraft.name }, owner.cookie)).status, 404);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jL2sAAAAASUVORK5CYII=', 'base64');
  const imagePath = origin + '/api/team/projects/group-a/post-a/image';
  const upload = cookie => fetch(imagePath, { method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'image/png' }, body: png });
  assert.equal((await upload(member.cookie)).status, 403);
  assert.equal((await upload(owner.cookie)).status, 200);
  assert.equal((await fetch(imagePath)).status, 401);
  const download = await fetch(imagePath, { headers: { Cookie: member.cookie } });
  assert.equal(download.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), png);
  assert.equal((await request('projects/group-a', undefined, member.cookie)).body.boards[0].downloadable, true);
  const before = (await request('projects/group-a', undefined, member.cookie)).body;
  const version = { name: 'Campanha atualizada', expected: before.updated,
    boards: [{ ...project.boards[0], name: 'Capa atualizada', png: png.toString('base64') }] };
  const versionPath = 'projects/group-a/version';
  assert.equal((await request(versionPath, version, member.cookie)).status, 403);
  const broken = { ...version, boards: [...version.boards, { id: 'post-z', name: 'Com erro', png: 'not-a-png' }] };
  assert.equal((await request(versionPath, broken, owner.cookie)).status, 400);
  assert.deepEqual((await request('projects/group-a', undefined, member.cookie)).body, before);
  assert.equal((await request(versionPath, version, owner.cookie)).status, 200);
  assert.equal((await request(versionPath, version, owner.cookie)).status, 409);
  const sent = (await request('projects/group-a', undefined, member.cookie)).body;
  assert.equal(sent.name, version.name);
  assert.deepEqual(sent.boards.map(board => board.name), ['Capa atualizada']);
  assert.equal(sent.boards[0].downloadable, true);
  const legacy = new DatabaseSync(path);
  legacy.prepare('INSERT INTO notes VALUES (?,?,?,?,1)').run('group-a', 'post-b', 'Legenda anterior', '[]');
  legacy.prepare('INSERT INTO comments VALUES (?,?,?,?,?,?,?,?)').run('legacy-comment', 'group-a', 'post-b', owner.body.current.id, null, 'Discussão anterior', '{}', 1);
  legacy.close();
  const item = 'projects/group-a/review';
  const merged = (await request(item, undefined, member.cookie)).body;
  assert.equal(merged.caption, 'Legenda anterior');
  assert.equal(merged.comments[0].body, 'Discussão anterior');
  assert.equal((await request(item, { caption: 'Legenda', links: ['https://drive.google.com.evil.example/file/d/doc/view'], revision: 0 }, owner.cookie)).status, 400);
  assert.equal((await request(item, { caption: 'Legenda', links: ['https://drive.google.com/file/d/arquivo/view?usp=sharing'], revision: 0 }, owner.cookie)).status, 200);
  assert.equal((await request(item, { caption: 'Antiga', links: [], revision: 0 }, member.cookie)).status, 409);
  assert.equal((await request(item + '/comments', { body: 'Olá @inexistente' }, owner.cookie)).status, 400);
  assert.equal((await request(item + '/comments', { body: 'Olá @rui' }, owner.cookie)).status, 200);
  const post = (await request(item, undefined, member.cookie)).body;
  assert.equal(post.caption, 'Legenda');
  assert.deepEqual(post.links, ['https://drive.google.com/file/d/arquivo/view']);
  assert.equal(post.comments[1].mentions.rui, member.body.current.id);
  assert.equal((await request(item + '/comments', { body: 'Vou revisar @lia', parent: post.comments[1].id }, member.cookie)).status, 200);
  assert.equal((await request('projects/group-a/post-b/comments', { body: 'Resposta', parent: post.comments[1].id }, member.cookie)).status, 404);
  assert.equal((await request(item, undefined, owner.cookie)).body.comments[2].parent, post.comments[1].id);
  assert.equal((await request(item + '/publication', { url: 'https://example.test/post' }, member.cookie)).status, 403);
  assert.equal((await request(item + '/publication', { url: 'http://example.test/post' }, owner.cookie)).status, 400);
  assert.equal((await request(item + '/publication', { url: 'https://example.test/post' }, owner.cookie)).status, 200);
  const shared = (await request('projects/group-a', undefined, member.cookie)).body;
  assert.equal(shared.owner, owner.body.current.id);
  assert.deepEqual(shared.participants, [member.body.current.id]);
  assert.equal(shared.publication.url, 'https://example.test/post');
  const db = new DatabaseSync(path);
  assert.match(db.prepare('SELECT password FROM profiles WHERE handle=?').get('lia').password, /^[\da-f]{32}:[\da-f]{128}$/);
  db.close();
  await assert.rejects(resetProfilePassword('rui', 'sete123', path), { status: 400 });
  await resetProfilePassword('rui', 'oito1234', path);
  assert.equal((await request(item, undefined, member.cookie)).status, 401);
  const newLogin = await request('login', { id: member.body.current.id, password: 'oito1234' });
  assert.equal(newLogin.status, 200);
  assert.equal((await request('profile/remove', { password: 'incorreta' }, newLogin.cookie)).status, 401);
  assert.equal((await request('profile/remove', { password: ownerInput.password }, owner.cookie)).status, 400);
  assert.equal((await request('profile/remove', { password: ownerInput.password, successor: member.body.current.id }, owner.cookie)).status, 200);
  assert.equal((await request('projects', undefined, owner.cookie)).status, 401);
  assert.equal((await request('login', { id: owner.body.current.id, password: ownerInput.password })).status, 401);
  const remaining = (await request('profiles', undefined, newLogin.cookie)).body;
  assert.deepEqual(remaining.profiles.map(profile => profile.id), [member.body.current.id]);
  assert.equal(remaining.current.admin, 1);
  assert.equal((await request(item, undefined, newLogin.cookie)).body.comments.length, 3);
  assert.equal((await request('projects/group-a/rename', { name: 'Campanha final' }, newLogin.cookie)).status, 200);
  assert.equal((await request('projects/group-a', undefined, newLogin.cookie)).body.name, 'Campanha final');
  assert.equal((await request('projects/group-a/archive', {}, newLogin.cookie)).status, 200);
  assert.equal((await request('projects', undefined, newLogin.cookie)).body.projects.length, 0);
  assert.equal((await request(item, undefined, newLogin.cookie)).status, 404);
  assert.equal((await request('projects/group-a/version', version, newLogin.cookie)).status, 404);
});

test('vercel deployments enforce trusted host, setupKey, and return 503 when remote database is unconfigured', async t => {
  const saved = {
    VERCEL: process.env.VERCEL,
    VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL,
    TURSO_DATABASE_URL: process.env.TURSO_DATABASE_URL
  };
  process.env.VERCEL = '1';
  process.env.VERCEL_PROJECT_PRODUCTION_URL = 'story-forge-2.vercel.app';
  delete process.env.TURSO_DATABASE_URL;
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  const unconfigured = createTeamHandler({ setupKey: 'vercel-secret' });
  const srv1 = createServer(unconfigured);
  await new Promise(resolve => srv1.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(r => srv1.close(r)); unconfigured.close(); });

  const rawGet = (port, path, headers = {}) => new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method: 'GET', headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
    });
    req.on('error', reject);
    req.end();
  });

  const port1 = srv1.address().port;
  const res503 = await rawGet(port1, '/api/team/profiles', { Host: 'story-forge-2.vercel.app' });
  assert.equal(res503.status, 503);
  const resBadHost = await rawGet(port1, '/api/team/profiles', { Host: 'evil.example' });
  assert.equal(resBadHost.status, 403);

  const dir = await mkdtemp(join(tmpdir(), 'storyforge-vercel-'));
  const handler = createTeamHandler({ path: join(dir, 'team.sqlite'), setupKey: 'vercel-secret' });
  const srv2 = createServer(handler);
  await new Promise(resolve => srv2.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(r => srv2.close(r));
    handler.close();
    await rm(dir, { recursive: true });
  });

  const port2 = srv2.address().port;
  const profilesRes = await rawGet(port2, '/api/team/profiles', { Host: 'story-forge-2.vercel.app' });
  assert.equal(profilesRes.status, 200);
  const profilesBody = profilesRes.body;
  assert.equal(profilesBody.needsSetup, true);
  assert.equal(profilesBody.needsKey, true);

  const badOrigin = await new Promise((resolve, reject) => {
    const payload = JSON.stringify({ name: 'Lia', avatar: 'color:0', password: 'frase de teste 123', code: 'vercel-secret' });
    const req = httpRequest({
      host: '127.0.0.1', port: port2, path: '/api/team/register', method: 'POST',
      headers: { Host: 'story-forge-2.vercel.app', Origin: 'https://evil.example', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
    }, res => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode }));
    });
    req.on('error', reject);
    req.end(payload);
  });
  assert.equal(badOrigin.status, 403);
});

test('normalizeTeamUrl reconstructs multi-segment rewritten Vercel team paths and query params', () => {
  assert.equal(normalizeTeamUrl('/api/team?__team_route=profiles'), '/api/team/profiles');
  assert.equal(normalizeTeamUrl('/api/team?__team_route=profile%2F459624b0-4a60'), '/api/team/profile/459624b0-4a60');
  assert.equal(
    normalizeTeamUrl('/api/team?__team_route=projects%2Fp1%2Fb1%2Fimage&checksum=abc123'),
    '/api/team/projects/p1/b1/image?checksum=abc123'
  );
  assert.equal(normalizeTeamUrl('/api/team/profiles'), '/api/team/profiles');
});
