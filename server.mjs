import { createServer } from "node:http";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { extname, join, normalize, resolve, relative, isAbsolute, sep } from "node:path";
import contentIdeas from "./api/content-ideas.js";
import { createTeamHandler } from "./lib/team.mjs";

const root = resolve(process.cwd());
const preferredPort = Number(process.env.PORT || 4173);
const team = createTeamHandler({ origin: process.env.STORYFORGE_ORIGIN, setupKey: process.env.STORYFORGE_SETUP_KEY });
const exportsDir = join(root, "exports");
const logosDir = join(root, "assets", "logos");
const textureDirs = [join(root, "assets", "textures"), join(root, "assets", "texture")];
const logoExtensions = new Set([".svg", ".png"]);
const textureExtensions = new Set([".png", ".jpg", ".jpeg", ".webp", ".svg"]);

const mime = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".webmanifest", "application/manifest+json; charset=utf-8"],
  [".png", "image/png"],
  [".ico", "image/vnd.microsoft.icon"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".svg", "image/svg+xml; charset=utf-8"],
  [".webp", "image/webp"],
  [".otf", "font/otf"],
  [".mp4", "video/mp4"],
  [".webm", "video/webm"],
]);

function safePath(urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath.split("?")[0]); } catch { return null; }
  const cleanPath = decoded === "/" ? "/index.html" : decoded;
  const absolute = normalize(join(root, cleanPath));
  const path = relative(root, absolute);
  if (isAbsolute(path) || path === '..' || path.startsWith('..' + sep) ||
      path.split(sep).some(part => part.startsWith('.')) || /\.sqlite(?:-wal|-shm)?$/i.test(path)) return null;
  return absolute;
}

function send(res, status, body, type = "text/plain; charset=utf-8") {
  res.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-frame-options": "SAMEORIGIN",
    "referrer-policy": "strict-origin-when-cross-origin",
  });
  res.end(body);
}

function sendJson(res, status, payload) {
  send(res, status, JSON.stringify(payload), "application/json; charset=utf-8");
}

function sanitizeFileName(name) {
  const fallback = `story-lpz-zero-${Date.now()}.png`;
  const raw = String(name || fallback);
  const extensionMatch = raw.match(/\.(png|mp4|webm)$/i);
  const extension = extensionMatch ? extensionMatch[1].toLowerCase() : "png";
  const clean = raw
    .replace(/\.(png|mp4|webm)$/i, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9_-]+/gi, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();

  return `${clean || "story-lpz-zero"}.${extension}`;
}

function readRequestBody(req, limit = 60 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function uniqueExportPath(fileName) {
  const extension = extname(fileName).toLowerCase();
  const parsed = fileName.slice(0, -extension.length);
  let candidate = join(exportsDir, `${parsed}${extension}`);
  let index = 2;

  while (true) {
    try {
      await stat(candidate);
      candidate = join(exportsDir, `${parsed}-${index}${extension}`);
      index += 1;
    } catch {
      return candidate;
    }
  }
}

async function saveExport(req, res) {
  try {
    const body = await readRequestBody(req);
    if (!body.length) {
      sendJson(res, 400, { ok: false, error: "Arquivo vazio" });
      return;
    }

    await mkdir(exportsDir, { recursive: true });
    const requestUrl = new URL(req.url || "/", "http://127.0.0.1");
    const fileName = sanitizeFileName(requestUrl.searchParams.get("filename"));
    const filePath = await uniqueExportPath(fileName);
    await writeFile(filePath, body);

    sendJson(res, 200, {
      ok: true,
      fileName: filePath.split(/[\\/]/).pop(),
      path: filePath,
      folder: exportsDir,
    });
  } catch (error) {
    sendJson(res, 500, { ok: false, error: error.message || "Erro ao salvar arquivo" });
  }
}

async function listLogos(res) {
  try {
    await mkdir(logosDir, { recursive: true });
    const entries = await readdir(logosDir, { withFileTypes: true });
    const files = [];

    for (const entry of entries) {
      if (!entry.isFile()) continue;

      const extension = extname(entry.name).toLowerCase();
      if (!logoExtensions.has(extension)) continue;

      const filePath = join(logosDir, entry.name);
      const info = await stat(filePath);
      files.push({
        name: entry.name,
        path: `/assets/logos/${encodeURIComponent(entry.name)}`,
        size: info.size,
      });
    }

    files.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    sendJson(res, 200, { ok: true, files });
  } catch (error) {
    sendJson(res, 500, { ok: false, error: error.message || "Erro ao listar logos" });
  }
}

async function listTextures(res) {
  try {
    const files = [];

    for (const textureDir of textureDirs) {
      await mkdir(textureDir, { recursive: true });
      const entries = await readdir(textureDir, { withFileTypes: true });
      const relativeDir = textureDir === textureDirs[1] ? "texture" : "textures";

      for (const entry of entries) {
        if (!entry.isFile()) continue;

        const extension = extname(entry.name).toLowerCase();
        if (!textureExtensions.has(extension)) continue;

        const filePath = join(textureDir, entry.name);
        const info = await stat(filePath);
        files.push({
          name: entry.name,
          path: `/assets/${relativeDir}/${encodeURIComponent(entry.name)}`,
          size: info.size,
        });
      }
    }

    files.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    sendJson(res, 200, { ok: true, files });
  } catch (error) {
    sendJson(res, 500, { ok: false, error: error.message || "Erro ao listar texturas" });
  }
}

async function randomFeedImage(req, res) {
  try {
    const photos = JSON.parse(await readFile(join(root, "assets/linkin-park/photos.json"), "utf8"));
    const photo = photos[Math.floor(Math.random() * photos.length)];
    res.writeHead(302, { location: photo.path, "cache-control": "no-store" });
    res.end();
  } catch { sendJson(res, 503, { ok: false, error: "Acervo local indisponível" }); }
}

const server = createServer(async (req, res) => {
  if ((req.url || "").startsWith("/api/team/")) {
    await team(req, res);
    return;
  }
  // Use the same integration locally and on Vercel.
  if (req.method === "GET" && (req.url || "").split("?")[0] === "/api/content-ideas") {
    await contentIdeas(req, res);
    return;
  }
  if (req.method === "GET" && (req.url || "").startsWith("/api/logos")) {
    await listLogos(res);
    return;
  }

  if (req.method === "GET" && (req.url || "").startsWith("/api/textures")) {
    await listTextures(res);
    return;
  }

  if (req.method === "GET" && (req.url || "").startsWith("/api/random-feed-image")) {
    await randomFeedImage(req, res);
    return;
  }

  if (
    req.method === "POST" &&
    ((req.url || "").startsWith("/api/save-png") || (req.url || "").startsWith("/api/save-export"))
  ) {
    await saveExport(req, res);
    return;
  }

  const filePath = safePath(req.url || "/");
  if (!filePath) {
    send(res, 403, "Forbidden");
    return;
  }

  try {
    const info = await stat(filePath);
    if (!info.isFile()) {
      send(res, 404, "Not found");
      return;
    }

    res.writeHead(200, {
      "content-type": mime.get(extname(filePath).toLowerCase()) || "application/octet-stream",
      "content-length": info.size,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-frame-options": "SAMEORIGIN",
      "referrer-policy": "strict-origin-when-cross-origin",
    });
    createReadStream(filePath).pipe(res);
  } catch (error) {
    if (filePath.endsWith("index.html")) {
      send(res, 500, "Missing index.html");
      return;
    }

    try {
      const html = await readFile(join(root, "index.html"));
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(html);
    } catch {
      send(res, 404, "Not found");
    }
  }
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    server.listen(0, "127.0.0.1");
    return;
  }
  throw error;
});

server.listen(preferredPort, "127.0.0.1", () => {
  const address = server.address();
  console.log(`LPZ Zero Story Maker: http://127.0.0.1:${address.port}`);
});
