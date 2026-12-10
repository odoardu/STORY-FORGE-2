import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname } from 'node:path';
import { driveImages, driveConfigPath, readDriveConfig } from '../lib/drive-images.mjs';

const defaultFolder = '1UtnRo3770o-4xNY2zK3kX2mfa1hS1Alr';

async function authorize(client, folder) {
  const state = randomBytes(32).toString('hex');
  const verifier = randomBytes(32).toString('base64url');
  let receive;
  const code = new Promise(resolve => { receive = resolve; });
  const server = createServer((req, res) => {
    const callback = new URL(req.url, 'http://127.0.0.1');
    const provided = Buffer.from(callback.searchParams.get('state') || '');
    const expected = Buffer.from(state);
    if (req.method !== 'GET' || callback.pathname !== '/oauth/callback' ||
      provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      res.writeHead(404).end();
      return;
    }
    const result = callback.searchParams.get('code');
    const selected = (callback.searchParams.get('picked_file_ids') || folder).split(',');
    const valid = result && !callback.searchParams.has('error') && selected.length === 1 && selected[0] === folder;
    res.writeHead(valid ? 200 : 400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer' });
    res.end(valid ? 'Autorização recebida. Volte ao terminal.' : 'Selecione a pasta configurada para o Story Forge.');
    receive(valid ? result : null);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const redirect = 'http://127.0.0.1:' + server.address().port + '/oauth/callback';
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({ client_id: client.client_id, redirect_uri: redirect,
    response_type: 'code', scope: 'https://www.googleapis.com/auth/drive.file', access_type: 'offline',
    prompt: 'consent', state, code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256', trigger_onepick: 'true', allow_folder_selection: 'true',
    mimetypes: 'application/vnd.google-apps.folder', file_ids: folder });
  console.log('Abra este endereço no navegador e autorize a pasta exibida.\n' + url);
  const expiry = setTimeout(() => receive(null), 5 * 60_000);
  let result;
  try { result = await code; }
  finally { clearTimeout(expiry); server.close(); }
  if (!result) throw Error('A autorização foi cancelada ou expirou. Execute o comando novamente.');
  const token = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
    body: new URLSearchParams({ code: result, client_id: client.client_id, client_secret: client.client_secret,
      redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: verifier })
  });
  if (!token.ok) throw Error('O Google recusou o código. Confira o cliente OAuth Desktop e tente novamente.');
  const { refresh_token: refreshToken } = await token.json();
  if (!refreshToken) throw Error('O Google não retornou autorização para acesso contínuo.');
  return refreshToken;
}

async function main() {
  const [source, target = defaultFolder] = process.argv.slice(2);
  if (source === '--check') {
    const drive = driveImages();
    if (!drive) throw Error('O Google Drive ainda não foi vinculado ao servidor.');
    await drive.checkFolder();
    console.log('O servidor tem acesso de gravação à pasta configurada.');
    return;
  }
  if (!source || !/^[\w-]{1,160}$/.test(target)) throw Error('Uso: node scripts/connect-drive.mjs caminho-do-cliente-oauth.json [id-da-pasta]');
  let client;
  try { ({ installed: client } = JSON.parse(await readFile(source, 'utf8'))); }
  catch { throw Error('Não foi possível ler o JSON do cliente OAuth. Confira o caminho local.'); }
  if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(client?.client_id || '') || !client?.client_secret) {
    throw Error('Use o JSON de um cliente OAuth do tipo aplicativo para computador.');
  }
  const stored = readDriveConfig();
  const config = {
    STORYFORGE_DRIVE_FOLDER: target,
    STORYFORGE_DRIVE_CLIENT_ID: client.client_id,
    STORYFORGE_DRIVE_CLIENT_SECRET: client.client_secret,
    STORYFORGE_DRIVE_REFRESH_TOKEN: await authorize(client, target),
    STORYFORGE_DRIVE_KEY: stored.STORYFORGE_DRIVE_KEY || process.env.STORYFORGE_DRIVE_KEY || randomBytes(32).toString('base64')
  };
  await driveImages(config).checkFolder();
  const path = driveConfigPath();
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temp = path + '.' + randomBytes(8).toString('hex') + '.tmp';
  try {
    await writeFile(temp, JSON.stringify(config), { flag: 'wx', mode: 0o600 });
    await rename(temp, path);
  } finally { await rm(temp, { force: true }); }
  console.log('Pasta autorizada. Reinicie o servidor para iniciar a sincronização.');
}

main().catch(error => {
  console.error(error.code ? 'Não foi possível concluir a configuração local.' : error.message);
  process.exitCode = 1;
});
