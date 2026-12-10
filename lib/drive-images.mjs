import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const drive = 'https://www.googleapis.com/drive/v3/files';
const upload = 'https://www.googleapis.com/upload/drive/v3/files';

export const driveConfigPath = () => join(process.env.LOCALAPPDATA || homedir(), 'StoryForge', 'drive.json');

export function readDriveConfig() {
  try { return JSON.parse(readFileSync(driveConfigPath(), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
}

export function driveImages(env = { ...process.env, ...readDriveConfig() }, fetchRequest = fetch) {
  const { STORYFORGE_DRIVE_FOLDER: folder, STORYFORGE_DRIVE_CLIENT_ID: clientId,
    STORYFORGE_DRIVE_CLIENT_SECRET: clientSecret, STORYFORGE_DRIVE_REFRESH_TOKEN: refresh,
    STORYFORGE_DRIVE_KEY: encodedKey } = env;
  if (![folder, clientId, clientSecret, refresh, encodedKey].some(Boolean)) return null;
  const key = Buffer.from(encodedKey || '', 'base64');
  if (!folder || !/^[\w-]{1,160}$/.test(folder) || !clientId || !clientSecret || !refresh || key.length !== 32) {
    throw Object.assign(Error('O armazenamento em nuvem precisa ser configurado.'), { status: 503 });
  }
  let token, expires = 0, renewal;
  async function authorize() {
    if (Date.now() < expires) return token;
    if (!renewal) renewal = (async () => {
      const response = await fetchRequest('https://oauth2.googleapis.com/token', {
        method: 'POST', signal: AbortSignal.timeout(20_000),
        body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refresh, grant_type: 'refresh_token' })
      });
      if (!response.ok) throw Error('Drive authorization');
      const data = await response.json();
      if (!data.access_token || !Number.isFinite(data.expires_in)) throw Error('Drive authorization');
      token = data.access_token;
      expires = Date.now() + Math.max(0, data.expires_in - 60) * 1000;
      return token;
    })();
    try { return await renewal; } finally { renewal = null; }
  }
  const unavailable = () => Object.assign(Error('O armazenamento em nuvem está indisponível. Tente novamente.'), { status: 502 });
  async function request(url, init = {}, accepted = []) {
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const access = await authorize();
        const response = await fetchRequest(url, {
          ...init, redirect: 'error', signal: AbortSignal.timeout(35_000),
          headers: { ...init.headers, Authorization: 'Bearer ' + access }
        });
        if (response.ok || accepted.includes(response.status)) return response;
        if (response.status !== 401 || attempt > 0) break;
        if (token === access) expires = 0;
        await response.body?.cancel();
      }
    } catch { /* Do not expose upstream credentials or response bodies. */ }
    throw unavailable();
  }
  function seal(png, scope) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(Buffer.from(scope));
    return Buffer.concat([nonce, cipher.update(png), cipher.final(), cipher.getAuthTag()]);
  }
  function open(encrypted, scope) {
    const decipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(0, 12));
    decipher.setAAD(Buffer.from(scope));
    decipher.setAuthTag(encrypted.subarray(-16));
    return Buffer.concat([decipher.update(encrypted.subarray(12, -16)), decipher.final()]);
  }
  return {
    seal, open,
    async checkFolder() {
      const response = await request(`${drive}/${folder}?fields=trashed,mimeType,capabilities(canAddChildren)&supportsAllDrives=true`);
      const target = await response.json();
      if (target.trashed || target.mimeType !== 'application/vnd.google-apps.folder' || !target.capabilities?.canAddChildren) {
        throw Error('Autorize uma pasta do Drive com permissão para adicionar arquivos.');
      }
    },
    async reserve() {
      const response = await request(drive + '/generateIds?count=1&space=drive');
      const [id] = (await response.json()).ids || [];
      if (!/^[\w-]{1,160}$/.test(id || '')) throw unavailable();
      return id;
    },
    async put(encrypted, id) {
      const metadata = { id, name: randomBytes(16).toString('hex') + '.bin', parents: [folder] };
      if (encrypted.length > 4_900_000) {
        const session = await request(upload + '?uploadType=resumable&fields=id&supportsAllDrives=true', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Upload-Content-Type': 'application/octet-stream', 'X-Upload-Content-Length': String(encrypted.length) },
          body: JSON.stringify(metadata)
        }, [409]);
        if (session.status === 409) return;
        const location = new URL(session.headers.get('location'));
        if (location.origin !== new URL(upload).origin || location.pathname !== new URL(upload).pathname) throw Error('Drive upload URL');
        await request(location, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: encrypted }, [409]);
        return;
      }
      const boundary = randomBytes(16).toString('hex');
      const prefix = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`;
      await request(upload + '?uploadType=multipart&fields=id&supportsAllDrives=true', {
        method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body: Buffer.concat([Buffer.from(prefix), encrypted, Buffer.from(`\r\n--${boundary}--\r\n`)])
      }, [409]);
    },
    async get(id) {
      const response = await request(`${drive}/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`);
      return Buffer.from(await response.arrayBuffer());
    },
    async remove(id) {
      await request(`${drive}/${encodeURIComponent(id)}?supportsAllDrives=true`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"trashed":true}'
      }, [404]);
    }
  };
}
