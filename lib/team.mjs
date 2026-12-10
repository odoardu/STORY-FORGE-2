import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { driveImages } from './drive-images.mjs';

const derive = promisify(scrypt);
const hash = value => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const day = 86_400_000;
const cookie = 'storyforge_team';
const idPattern = /^[\w-]{1,100}$/;
const profileFields = 'id, name, handle, avatar, admin';
const postReview = '@post';
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

export function databasePath(root = process.cwd()) {
  const path = resolve(process.env.STORYFORGE_TEAM_DB || join(process.env.LOCALAPPDATA || homedir(), 'StoryForge', 'team.sqlite'));
  const location = relative(root, path);
  if (location !== '..' && !location.startsWith('..' + sep) && !isAbsolute(location)) {
    throw new Error('STORYFORGE_TEAM_DB precisa ficar fora da pasta do site.');
  }
  return path;
}

function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, handle TEXT UNIQUE NOT NULL,
      avatar TEXT NOT NULL, password TEXT NOT NULL, admin INTEGER NOT NULL, inactive INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES profiles(id), expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS invites (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS attempts (key TEXT PRIMARY KEY, uses INTEGER NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES profiles(id), name TEXT NOT NULL, boards TEXT NOT NULL,
      updated INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notes (
      project TEXT NOT NULL REFERENCES projects(id), board TEXT NOT NULL,
      caption TEXT NOT NULL DEFAULT '', links TEXT NOT NULL DEFAULT '[]', revision INTEGER NOT NULL,
      PRIMARY KEY(project, board)
    );
    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), board TEXT NOT NULL,
      author TEXT NOT NULL REFERENCES profiles(id), parent TEXT REFERENCES comments(id),
      body TEXT NOT NULL, mentions TEXT NOT NULL, created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS comments_item ON comments(project, board, created);
    CREATE TABLE IF NOT EXISTS contributors (
      project TEXT NOT NULL REFERENCES projects(id), user_id TEXT NOT NULL REFERENCES profiles(id),
      PRIMARY KEY(project, user_id)
    );
    CREATE TABLE IF NOT EXISTS publications (
      project TEXT PRIMARY KEY REFERENCES projects(id), url TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES profiles(id), created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS project_images (
      project TEXT NOT NULL REFERENCES projects(id), board TEXT NOT NULL,
      checksum TEXT NOT NULL, drive_id TEXT, png BLOB, sealed BLOB, pending_id TEXT, PRIMARY KEY(project, board)
    );
    CREATE TABLE IF NOT EXISTS drive_garbage (id TEXT PRIMARY KEY);
  `);
  if (!db.prepare('PRAGMA table_info(profiles)').all().some(column => column.name === 'inactive')) {
    db.exec('ALTER TABLE profiles ADD COLUMN inactive INTEGER NOT NULL DEFAULT 0');
  }
  if (!db.prepare('PRAGMA table_info(projects)').all().some(column => column.name === 'archived')) {
    db.exec('ALTER TABLE projects ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');
  }
  const imageColumns = db.prepare('PRAGMA table_info(project_images)').all().map(column => column.name);
  if (!imageColumns.includes('sealed')) db.exec('ALTER TABLE project_images ADD COLUMN sealed BLOB');
  if (!imageColumns.includes('pending_id')) db.exec('ALTER TABLE project_images ADD COLUMN pending_id TEXT');
  return db;
}

function string(value, max, message, required = true) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail(400, message);
  return value.trim();
}

function profileInput(value) {
  const name = string(value.name, 60, 'Preencha o nome de exibição (até 60 caracteres).');
  const avatar = string(value.avatar, 230_000, 'Escolha um avatar válido.');
  if (!/^color:[0-5]$/.test(avatar)) {
    const match = /^data:image\/(jpeg|png|webp);base64,([a-z0-9+/]+={0,2})$/i.exec(avatar);
    if (!match) fail(400, 'Use uma foto JPEG, PNG ou WebP.');
    const bytes = Buffer.from(match[2], 'base64');
    const valid = match[1] === 'jpeg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      : match[1] === 'png' ? bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
      : bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP';
    if (!valid || bytes.length > 165_000) fail(400, 'Foto inválida ou grande demais.');
  }
  return { name, avatar };
}

async function passwordHash(password, salt = randomBytes(16).toString('hex')) {
  const key = await derive(password, salt, 64, { N: 65536, r: 8, p: 1, maxmem: 96 * 1024 * 1024 });
  return `${salt}:${key.toString('hex')}`;
}

export function driveLink(value) {
  const input = string(value, 2048, 'Informe um link válido do Google Drive.');
  let url;
  try { url = new URL(input); } catch { fail(400, 'Informe um link válido do Google Drive.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) fail(400, 'Use um link HTTPS do Google Drive.');
  const drive = url.hostname === 'drive.google.com';
  const docs = url.hostname === 'docs.google.com';
  const folder = /^\/drive\/(?:u\/\d+\/)?folders\/([\w-]+)(?:\/|$)/.exec(url.pathname);
  const file = /^\/file\/d\/([\w-]+)(?:\/|$)/.exec(url.pathname);
  const document = /^\/(document|spreadsheets|presentation|forms|drawings)\/d\/([\w-]+)(?:\/|$)/.exec(url.pathname);
  const legacy = drive && url.pathname === '/open' ? url.searchParams.get('id') : null;
  let canonical;
  if (drive && folder) canonical = 'https://drive.google.com/drive/folders/' + folder[1];
  else if (drive && (file || (legacy && /^[\w-]{1,150}$/.test(legacy)))) canonical = 'https://drive.google.com/file/d/' + (file?.[1] || legacy) + '/view';
  else if (docs && document) canonical = `https://docs.google.com/${document[1]}/d/${document[2]}/edit`;
  else fail(400, 'Cole o link de um arquivo ou de uma pasta do Google Drive.');
  const resourceKey = url.searchParams.get('resourcekey');
  return resourceKey && /^[\w-]{1,150}$/.test(resourceKey)
    ? canonical + '?resourcekey=' + resourceKey : canonical;
}

async function readBytes(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail(413, 'O envio excede o limite.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function payload(req, limit = 300_000) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, 'Envie dados JSON.');
  const data = await readBytes(req, limit);
  try {
    const value = JSON.parse(data);
    if (!value || Array.isArray(value) || typeof value !== 'object') throw Error();
    return value;
  } catch { fail(400, 'Dados inválidos.'); }
}

export function createTeamHandler({ path, origin, setupKey, storage = driveImages } = {}) {
  let db, provider, retry, syncing, closed = false, hashing = 0;
  const cloud = () => { if (provider === undefined) provider = storage(); return provider; };
  const sql = (query, ...values) => db.prepare(query).run(...values);
  const one = (query, ...values) => db.prepare(query).get(...values);
  const all = (query, ...values) => db.prepare(query).all(...values);
  const imageUpsert = `INSERT INTO project_images (project,board,checksum,png,sealed) VALUES (?,?,?,?,?)
    ON CONFLICT(project,board) DO UPDATE SET checksum=excluded.checksum,png=excluded.png,sealed=excluded.sealed,
    drive_id=NULL,pending_id=NULL`;
  const imageSelect = 'SELECT checksum,drive_id,png,sealed,pending_id FROM project_images WHERE project=? AND board=?';
  function retire(image) {
    for (const id of [image?.drive_id, image?.pending_id]) {
      if (id) sql('INSERT OR IGNORE INTO drive_garbage VALUES (?)', id);
    }
  }
  function saveImage(project, board, checksum, png, previous, drive) {
    const sealed = drive?.seal(png, project + '/' + board) ?? null;
    retire(previous);
    sql(imageUpsert, project, board, checksum, sealed ? null : png, sealed);
  }
  function flushDrive() {
    if (closed) return Promise.resolve();
    syncing ||= (async () => {
      const drive = cloud();
      if (!drive) return;
      db ||= openDatabase(path || databasePath());
      // Encrypt existing local copies before queueing, including images saved before Drive was connected.
      for (const row of all('SELECT project,board,png FROM project_images WHERE png IS NOT NULL LIMIT 12')) {
        const sealed = drive.seal(row.png, row.project + '/' + row.board);
        sql('UPDATE project_images SET png=NULL,sealed=? WHERE project=? AND board=?', sealed, row.project, row.board);
      }
      for (const row of all(`SELECT project,board,checksum,pending_id FROM project_images
        WHERE drive_id IS NULL AND sealed IS NOT NULL ORDER BY rowid LIMIT 6`)) {
        if (closed) return;
        const { project, board, checksum } = row;
        const id = row.pending_id || await drive.reserve();
        if (closed) return;
        if (!row.pending_id) {
          const reserved = sql(`UPDATE project_images SET pending_id=?
            WHERE project=? AND board=? AND checksum=? AND pending_id IS NULL AND drive_id IS NULL`, id, project, board, checksum);
          if (!reserved.changes) continue;
        }
        const image = one(imageSelect, project, board);
        if (image?.pending_id !== id) continue;
        await drive.put(image.sealed, id);
        if (closed) return;
        const saved = sql(`UPDATE project_images SET drive_id=?,pending_id=NULL
          WHERE project=? AND board=? AND pending_id=?`, id, project, board, id);
        if (!saved.changes) retire({ drive_id: id });
      }
      for (const { id } of all('SELECT id FROM drive_garbage LIMIT 12')) {
        if (closed) return;
        await drive.remove(id);
        if (!closed) sql('DELETE FROM drive_garbage WHERE id=?', id);
      }
    })().finally(() => { syncing = undefined; });
    return syncing;
  }
  function syncSoon() {
    if (closed || retry || !cloud()) return;
    retry = setTimeout(async function tick() {
      try { await flushDrive(); } catch { /* The pending image stays queued for the next attempt. */ }
      if (!closed) {
        retry = setTimeout(tick, 30_000);
        retry.unref();
      }
    }, 100);
    retry.unref();
  }
  const profiles = () => all(`SELECT ${profileFields} FROM profiles WHERE inactive=0 ORDER BY name COLLATE NOCASE`);
  function projectSummary(row) {
    const publication = one('SELECT url,user_id,created FROM publications WHERE project=?', row.id) || null;
    const participants = all(`SELECT user_id AS id FROM contributors WHERE project=?
      UNION SELECT author AS id FROM comments WHERE project=?`, row.id, row.id)
      .map(entry => entry.id).filter(id => id !== row.owner);
    return { ...row, publication, participants };
  }

  async function boundedHash(password, salt) {
    if (hashing >= 2) fail(429, 'Aguarde um instante e tente novamente.');
    hashing++;
    try { return await passwordHash(password, salt); } finally { hashing--; }
  }

  function throttle(key, limit) {
    const now = Date.now();
    sql('DELETE FROM attempts WHERE expires <= ?', now);
    const count = one('SELECT uses FROM attempts WHERE key = ?', key)?.uses ?? 0;
    if (count >= limit) fail(429, 'Muitas tentativas. Aguarde alguns minutos.');
    sql('INSERT INTO attempts VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET uses=uses+1', key, now + 5 * 60_000);
  }

  function setSession(res, profile, secure) {
    const token = secret();
    sql('DELETE FROM sessions WHERE expires <= ?', Date.now());
    sql('INSERT INTO sessions VALUES (?,?,?)', hash(token), profile.id, Date.now() + 7 * day);
    sessionCookie(res, token, 7 * 86400, secure);
  }
  function sessionCookie(res, value, seconds, secure) {
    res.setHeader('Set-Cookie', `${cookie}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${secure ? '; Secure' : ''}`);
  }

  function review(projectId) {
    if (!one('SELECT id FROM projects WHERE id=? AND archived=0', projectId)) fail(404, 'Post não encontrado.');
    if (one('SELECT revision FROM notes WHERE project=? AND board=?', projectId, postReview)) return;
    // Older versions attached reviews to individual boards. Move their activity to the post.
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!one('SELECT revision FROM notes WHERE project=? AND board=?', projectId, postReview)) {
        const previous = all('SELECT caption,links FROM notes WHERE project=? ORDER BY rowid', projectId);
        const caption = [...new Set(previous.map(note => note.caption).filter(Boolean))].join('\n\n');
        const links = [...new Set(previous.flatMap(note => JSON.parse(note.links)))];
        sql('INSERT INTO notes VALUES (?,?,?,?,0)', projectId, postReview, caption, JSON.stringify(links));
        sql('UPDATE comments SET board=? WHERE project=? AND board<>?', postReview, projectId, postReview);
      }
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }

  async function route(req, res) {
    const configured = origin ? new URL(origin) : null;
    const localHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host || '');
    if (!configured && !localHost) fail(403, 'Origem não configurada.');
    const expected = configured?.origin || `http://${req.headers.host}`;
    if (req.method !== 'GET' && req.headers.origin !== expected) fail(403, 'Origem inválida.');
    const secure = configured?.protocol === 'https:';
    const url = new URL(req.url, expected);
    const parts = url.pathname.split('/').slice(3);
    const [section, projectId, boardId, operation] = parts;
    db ||= openDatabase(path || databasePath());
    const token = (req.headers.cookie || '').match(/(?:^|;\s*)storyforge_team=([\w-]{43})(?:;|$)/)?.[1];
    const current = token ? one(`SELECT p.id,p.name,p.handle,p.avatar,p.admin FROM profiles p
      JOIN sessions s ON s.user_id=p.id WHERE s.token=? AND s.expires>? AND p.inactive=0`, hash(token), Date.now()) : null;
    const get = req.method === 'GET';
    const post = req.method === 'POST';

    if (section === 'profiles' && !projectId && get) {
      const entries = profiles();
      return { profiles: entries, current, needsSetup: !entries.length, needsKey: !!(setupKey || configured) };
    }
    if (section === 'register' && post) {
      const value = await payload(req);
      throttle('register', 18);
      const first = !one('SELECT id FROM profiles WHERE inactive=0 LIMIT 1');
      const code = typeof value.code === 'string' && value.code.length <= 256 ? value.code.trim() : '';
      if (first && (setupKey ? hash(code) !== hash(setupKey) : !!configured)) fail(403, 'Informe a chave de configuração.');
      if (!first && !one('SELECT token FROM invites WHERE token=? AND expires>?', hash(code), Date.now())) fail(403, 'Convite inválido ou expirado.');
      const input = profileInput(value);
      const password = await boundedHash(validPassword(value.password));
      const id = randomUUID();
      db.exec('BEGIN IMMEDIATE');
      try {
        if (first && one('SELECT id FROM profiles WHERE inactive=0 LIMIT 1')) fail(409, 'Já existe um administrador. Solicite um convite.');
        if (!first && !sql('DELETE FROM invites WHERE token=? AND expires>?', hash(code), Date.now()).changes) fail(403, 'Este convite já foi usado ou expirou.');
        const base = input.name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
          .replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 19);
        let handle = base.length >= 3 ? base : 'perfil';
        const stem = handle;
        for (let suffix = 2; one('SELECT id FROM profiles WHERE handle=?', handle); suffix++) {
          handle = stem + '_' + suffix;
        }
        sql('INSERT INTO profiles (id,name,handle,avatar,password,admin) VALUES (?,?,?,?,?,?)', id, input.name, handle, input.avatar, password, Number(first));
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      if (token) sql('DELETE FROM sessions WHERE token=?', hash(token));
      const profile = one(`SELECT ${profileFields} FROM profiles WHERE id=?`, id);
      setSession(res, profile, secure);
      return { current: profile };
    }
    if (section === 'login' && post) {
      const value = await payload(req);
      if (!idPattern.test(value.id || '') || typeof value.password !== 'string' || value.password.length > 128) fail(400, 'Informe o perfil e a senha.');
      const profile = one(`SELECT ${profileFields},password FROM profiles WHERE id=? AND inactive=0`, value.id);
      if (!profile) fail(401, 'Perfil ou senha inválidos.');
      throttle('login:' + profile.id, 10);
      const candidate = await boundedHash(value.password, profile.password.split(':')[0]);
      if (!timingSafeEqual(Buffer.from(candidate), Buffer.from(profile.password))) fail(401, 'Perfil ou senha inválidos.');
      // A password reset can occur while scrypt is running.
      if (one('SELECT password FROM profiles WHERE id=?', profile.id)?.password !== profile.password) fail(401, 'A senha mudou. Entre novamente.');
      if (token) sql('DELETE FROM sessions WHERE token=?', hash(token));
      sql('DELETE FROM attempts WHERE key=?', 'login:' + profile.id);
      const { password: _password, ...publicProfile } = profile;
      setSession(res, publicProfile, secure);
      return { current: publicProfile };
    }
    if (!current) fail(401, 'Entre com seu perfil para continuar.');
    if (section === 'logout' && post) {
      sql('DELETE FROM sessions WHERE token=?', hash(token));
      sessionCookie(res, '', 0, secure);
      return {};
    }
    if (section === 'invites' && post) {
      if (!current.admin) fail(403, 'Somente o administrador pode criar convites.');
      const code = secret();
      sql('DELETE FROM invites WHERE expires<=?', Date.now());
      sql('INSERT INTO invites VALUES (?,?)', hash(code), Date.now() + day);
      return { code };
    }
    if (section === 'profile' && projectId === 'remove' && post) {
      const value = await payload(req);
      if (typeof value.password !== 'string' || !value.password || value.password.length > 128) fail(400, 'Informe sua senha.');
      const account = one('SELECT password FROM profiles WHERE id=? AND inactive=0', current.id);
      if (!account) fail(401, 'Entre com seu perfil para continuar.');
      const key = 'remove:' + current.id;
      throttle(key, 8);
      const candidate = await boundedHash(value.password, account.password.split(':')[0]);
      if (!timingSafeEqual(Buffer.from(candidate), Buffer.from(account.password))) fail(401, 'Senha incorreta.');
      db.exec('BEGIN IMMEDIATE');
      try {
        const fresh = one('SELECT admin,password FROM profiles WHERE id=? AND inactive=0', current.id);
        if (!fresh || fresh.password !== account.password) fail(409, 'O perfil mudou. Entre novamente.');
        const others = all('SELECT id,admin FROM profiles WHERE inactive=0 AND id<>?', current.id);
        if (fresh.admin && others.length && !others.some(profile => profile.admin)) {
          const successor = others.find(profile => profile.id === value.successor);
          if (!successor) fail(400, 'Escolha quem ficará como administrador.');
          sql('UPDATE profiles SET admin=1 WHERE id=?', successor.id);
        }
        sql(`UPDATE profiles SET inactive=1, admin=0, name='Perfil removido',
          avatar='color:5', handle=?, password='' WHERE id=?`, 'removido-' + current.id, current.id);
        sql('DELETE FROM sessions WHERE user_id=?', current.id);
        sql('DELETE FROM attempts WHERE key=? OR key=?', key, 'login:' + current.id);
        if (!others.length) sql('DELETE FROM invites');
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      sessionCookie(res, '', 0, secure);
      return {};
    }
    if (section === 'profile' && post) {
      const value = await payload(req);
      const id = projectId || current.id;
      if (id !== current.id && !current.admin) fail(403, 'Edite somente seu próprio perfil.');
      if (!one('SELECT id FROM profiles WHERE id=? AND inactive=0', id)) fail(404, 'Perfil não encontrado.');
      const { name, avatar } = profileInput(value);
      sql('UPDATE profiles SET name=?,avatar=? WHERE id=?', name, avatar, id);
      return { current: one(`SELECT ${profileFields} FROM profiles WHERE id=?`, current.id) };
    }
    if (section !== 'projects') fail(404, 'Recurso não encontrado.');
    if (!projectId && get) return {
      projects: all(`SELECT id,owner,name,updated,json_extract(boards,'$[0].cover') AS cover
        FROM projects WHERE archived=0 ORDER BY updated DESC`).map(projectSummary)
    };
    if (!idPattern.test(projectId || '')) fail(400, 'Projeto inválido.');
    if (boardId === 'draft' && !operation && post) {
      const { name } = await payload(req);
      sql(`INSERT INTO projects (id,owner,name,boards,updated) VALUES (?,?,?,'[]',?)
        ON CONFLICT(id) DO NOTHING`, projectId, current.id, string(name, 100, 'Informe o nome do projeto.'), Date.now());
      const project = one('SELECT id,owner,name,updated,archived FROM projects WHERE id=?', projectId);
      if (project.archived) fail(404, 'Post não encontrado.');
      return {};
    }
    if ((boardId === 'rename' || boardId === 'archive') && !operation && post) {
      const project = one('SELECT owner FROM projects WHERE id=? AND archived=0', projectId);
      if (!project) fail(404, 'Post não encontrado.');
      if (project.owner !== current.id && !current.admin) fail(403, 'Somente o responsável pode gerenciar este projeto.');
      if (boardId === 'archive') sql('UPDATE projects SET archived=1, updated=updated+1 WHERE id=? AND archived=0', projectId);
      else {
        const value = await payload(req);
        const name = string(value.name, 100, 'Informe o nome do projeto.');
        const result = sql('UPDATE projects SET name=?,updated=MAX(updated+1,?) WHERE id=? AND archived=0', name, Date.now(), projectId);
        if (!result.changes) fail(404, 'Post não encontrado.');
      }
      return {};
    }
    if (operation === 'image' && idPattern.test(boardId) && (get || post)) {
      const project = one('SELECT owner,boards FROM projects WHERE id=? AND archived=0', projectId);
      const board = project && JSON.parse(project.boards).find(entry => entry.id === boardId);
      if (!board) fail(404, 'Prancheta não encontrada.');
      if (post && project.owner !== current.id && !current.admin) fail(403, 'Somente o responsável pode enviar imagens.');
      const old = one(imageSelect, projectId, boardId);
      const scope = projectId + '/' + boardId;
      if (get) {
        if (!old) fail(404, 'Imagem não encontrada.');
        const requested = url.searchParams.get('checksum');
        if (requested && requested !== old.checksum) fail(409, 'A arte foi atualizada. Reabra o projeto para baixar a nova versão.');
        let png = old.png;
        if (!png) {
          const drive = cloud();
          if (!drive) fail(503, 'O armazenamento em nuvem precisa ser configurado.');
          const sealed = old.sealed || await drive.get(old.drive_id);
          try {
            png = drive.open(sealed, scope);
            if (hash(png) !== old.checksum) throw Error();
          } catch { fail(502, 'Não foi possível validar a imagem armazenada.'); }
          if (!old.sealed) {
            sql('UPDATE project_images SET sealed=? WHERE project=? AND board=? AND drive_id=?', sealed, projectId, boardId, old.drive_id);
          }
        }
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Content-Disposition', `attachment; filename="arte.png"; filename*=UTF-8''${encodeURIComponent(board.name + '.png').replace(/'/g, '%27')}`);
        res.end(png);
        return;
      }
      if (req.headers['content-type'] !== 'image/png') fail(415, 'Envie uma imagem PNG.');
      const png = await readBytes(req, 12_000_000);
      if (!png.subarray(0, 8).equals(pngSignature)) fail(400, 'Imagem PNG inválida.');
      const checksum = hash(png);
      const drive = cloud();
      db.exec('BEGIN IMMEDIATE');
      try {
        const latest = one(imageSelect, projectId, boardId);
        const freshProject = one('SELECT boards FROM projects WHERE id=? AND archived=0', projectId);
        if (latest?.checksum !== old?.checksum || !freshProject ||
          !JSON.parse(freshProject.boards).some(entry => entry.id === boardId)) fail(409, 'A prancheta mudou durante o envio. Tente novamente.');
        if (latest?.checksum !== checksum) saveImage(projectId, boardId, checksum, png, latest, drive);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      syncSoon();
      return {};
    }
    if (!boardId && get) {
      const project = one('SELECT id,owner,name,boards,updated FROM projects WHERE id=? AND archived=0', projectId);
      if (!project) fail(404, 'Post não encontrado.');
      const images = new Map(all('SELECT board,checksum FROM project_images WHERE project=?', projectId).map(row => [row.board, row.checksum]));
      const boards = JSON.parse(project.boards).map(board => images.has(board.id) ? { ...board, downloadable: true, imageChecksum: images.get(board.id) } : board);
      return projectSummary({ ...project, boards });
    }
    if ((!boardId || boardId === 'version') && post) {
      const complete = boardId === 'version';
      const old = one('SELECT owner,updated,boards,archived FROM projects WHERE id=?', projectId);
      if (old?.archived) fail(404, 'Post não encontrado.');
      if (old && old.owner !== current.id && !current.admin) fail(403, 'Apenas o responsável pelo projeto pode atualizar as artes.');
      const value = await payload(req, complete ? 64_000_000 : 8_500_000);
      if (complete && value.expected !== (old?.updated ?? null)) fail(409, 'O projeto foi atualizado em outra sessão. Reabra o projeto antes de continuar.');
      const name = string(value.name, 100, 'Informe o nome do projeto.');
      if (!Array.isArray(value.boards) || (!complete && !value.boards.length) || value.boards.length > 100) fail(400, 'Lista de pranchetas inválida. O limite é de 100.');
      const ids = new Set();
      const boards = value.boards.map(board => {
        if (!board || typeof board.id !== 'string' || !idPattern.test(board.id) || ids.has(board.id)) fail(400, 'Identificador de prancheta inválido.');
        ids.add(board.id);
        const cover = typeof board.cover === 'string' && board.cover.length <= 80_000 &&
          /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(board.cover) ? board.cover : null;
        const sourceBoard = idPattern.test(board.sourceBoard || '') ? board.sourceBoard : null;
        const formats = ['feed', 'informative', 'polaroid', 'closing', 'stories', 'reels'];
        const format = formats.includes(board.format) ? board.format : null;
        const index = Number.isInteger(board.index) && board.index >= 0 && board.index < 100 ? board.index : 0;
        return { id: board.id, name: string(board.name, 100, 'Prancheta sem nome.'), ...(cover && { cover }),
          ...(sourceBoard && { sourceBoard }), ...(format && { format, index }) };
      });
      const commit = () => sql(`INSERT INTO projects (id,owner,name,boards,updated) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        name=excluded.name,boards=excluded.boards,updated=excluded.updated`, projectId, current.id, name, JSON.stringify(boards), Math.max(Date.now(), (old?.updated || 0) + 1));
      if (!complete) {
        if (one('SELECT archived FROM projects WHERE id=?', projectId)?.archived) fail(404, 'Post não encontrado.');
        commit();
        return {};
      }
      const drive = cloud();
      const prior = new Map(JSON.parse(old?.boards || '[]').map(board => [board.id, board]));
      const replacements = new Map();
      for (const board of value.boards) {
        if (!board.png) continue;
        if (typeof board.png !== 'string' || board.png.length > 16_000_000) fail(413, 'Uma arte excede 12 MB.');
        const png = Buffer.from(board.png, 'base64');
        if (!png.subarray(0, 8).equals(pngSignature)) fail(400, 'Imagem PNG inválida.');
        replacements.set(board.id, { png, checksum: hash(png) });
      }
      db.exec('BEGIN IMMEDIATE');
      try {
        if (one('SELECT updated FROM projects WHERE id=?', projectId)?.updated !== old?.updated) fail(409, 'O projeto foi atualizado em outra sessão. Reabra o projeto antes de continuar.');
        commit();
        const stored = new Map(all('SELECT board,checksum,drive_id,pending_id FROM project_images WHERE project=?', projectId).map(row => [row.board, row]));
        for (const [id, image] of stored) {
          const board = boards.find(entry => entry.id === id);
          if (board && (replacements.has(id) || board.cover === prior.get(id)?.cover)) continue;
          retire(image);
          sql('DELETE FROM project_images WHERE project=? AND board=?', projectId, id);
        }
        for (const [id, { png, checksum }] of replacements) {
          const previous = stored.get(id);
          if (previous?.checksum !== checksum) saveImage(projectId, id, checksum, png, previous, drive);
        }
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      syncSoon();
      return {};
    }
    if (boardId !== 'review') fail(404, 'Abra a revisão do post completo.');
    review(projectId);
    if (operation === 'publication' && post) {
      const project = one('SELECT owner FROM projects WHERE id=?', projectId);
      if (project.owner !== current.id && !current.admin) fail(403, 'Somente o criador do post ou o administrador pode registrar a publicação.');
      const value = await payload(req);
      let link;
      try { link = new URL(string(value.url, 2048, 'Informe o link da publicação.')); }
      catch { fail(400, 'Informe o link HTTPS da publicação.'); }
      if (link.protocol !== 'https:' || link.username || link.password) fail(400, 'Informe o link HTTPS da publicação.');
      sql(`INSERT INTO publications VALUES (?,?,?,?) ON CONFLICT(project) DO UPDATE SET
        url=excluded.url,user_id=excluded.user_id,created=excluded.created`, projectId, link.href, current.id, Date.now());
      return {};
    }
    const note = one('SELECT caption,links,revision FROM notes WHERE project=? AND board=?', projectId, postReview);
    if (!operation && get) {
      const comments = all('SELECT * FROM comments WHERE project=? AND board=? ORDER BY created,rowid', projectId, postReview)
        .map(({ id, author, parent, body, mentions, created }) => ({ id, author, parent, body, mentions: JSON.parse(mentions), created }));
      return { caption: note?.caption ?? '', links: JSON.parse(note?.links ?? '[]'), revision: note?.revision ?? 0, comments };
    }
    if (!operation && post) {
      const value = await payload(req);
      const caption = string(value.caption, 4000, 'A legenda pode ter até 4.000 caracteres.', false);
      if (!Array.isArray(value.links) || value.links.length > 8) fail(400, 'Associe até 8 links por prancheta.');
      const links = [...new Set(value.links.map(driveLink))];
      const revision = one('SELECT revision FROM notes WHERE project=? AND board=?', projectId, postReview).revision;
      if (value.revision !== revision) fail(409, 'A legenda foi atualizada por outra pessoa. Reabra os detalhes antes de salvar.');
      sql(`INSERT INTO notes VALUES (?,?,?,?,?) ON CONFLICT(project,board) DO UPDATE SET
        caption=excluded.caption,links=excluded.links,revision=excluded.revision`, projectId, postReview, caption, JSON.stringify(links), revision + 1);
      sql('INSERT OR IGNORE INTO contributors VALUES (?,?)', projectId, current.id);
      return { revision: revision + 1 };
    }
    if (operation === 'comments' && post) {
      const value = await payload(req);
      const body = string(value.body, 2000, 'Escreva um comentário de até 2.000 caracteres.');
      const parent = value.parent || null;
      if (parent && (typeof parent !== 'string' || !one('SELECT id FROM comments WHERE id=? AND project=? AND board=?', parent, projectId, postReview))) fail(400, 'Comentário original não encontrado.');
      const mentions = Object.create(null);
      for (const match of body.matchAll(/(?<![\p{L}\p{N}_@])@([a-z0-9_]{3,24})(?![\p{L}\p{N}_])/giu)) {
        const handle = match[1].toLowerCase();
        const profile = one('SELECT id FROM profiles WHERE handle=? AND inactive=0', handle);
        if (!profile) fail(400, `Não existe um perfil @${handle}.`);
        mentions[handle] = profile.id;
      }
      sql('INSERT INTO comments VALUES (?,?,?,?,?,?,?,?)', randomUUID(), projectId, postReview, current.id, parent, body, JSON.stringify(mentions), Date.now());
      return {};
    }
    fail(404, 'Recurso não encontrado.');
  }

  const handler = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const value = await route(req, res);
      if (!res.writableEnded) res.end(JSON.stringify(value));
    }
    catch (error) {
      res.statusCode = error.status || 500;
      if (!error.status) console.error('Story Forge Team:', error.code || error.name);
      res.end(JSON.stringify({ error: error.status ? error.message : 'Serviço da equipe indisponível.' }));
    }
  };
  handler.syncDrive = flushDrive;
  handler.close = () => {
    closed = true;
    clearTimeout(retry);
    db?.close();
    db = undefined;
  };
  try { syncSoon(); } catch { console.error('Story Forge: configuração do Google Drive incompleta.'); }
  return handler;
}

function validPassword(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) fail(400, 'Use uma senha de 8 a 128 caracteres.');
  return password;
}

export async function resetProfilePassword(handle, password, path = databasePath()) {
  const db = openDatabase(path);
  try {
    const result = await passwordHash(validPassword(password));
    db.exec('BEGIN IMMEDIATE');
    try {
      const profile = db.prepare('SELECT id FROM profiles WHERE handle=? AND inactive=0').get(handle);
      if (!profile) throw new Error('Perfil não encontrado.');
      db.prepare('UPDATE profiles SET password=? WHERE id=?').run(result, profile.id);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(profile.id);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  } finally { db.close(); }
}
