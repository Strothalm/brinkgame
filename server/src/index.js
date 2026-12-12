import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hub } from './hub.js';

const here = path.dirname(fileURLToPath(import.meta.url));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.map': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

// Song clips: the pack only stores a Deezer track number. Deezer's preview links expire, so the
// server asks for a fresh one and sends the player there (30 second preview, nothing is stored).
const previewCache = new Map(); // id -> { url, until }
let previewWindow = { start: 0, count: 0 };

async function deezerPreview(id) {
  const hit = previewCache.get(id);
  if (hit && hit.until > Date.now()) return hit.url;
  const res = await fetch(`https://api.deezer.com/track/${id}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) return null;
  const data = await res.json();
  const url = typeof data?.preview === 'string' && data.preview.startsWith('https://') ? data.preview : null;
  if (url) {
    if (previewCache.size > 500) previewCache.clear();
    previewCache.set(id, { url, until: Date.now() + 5 * 60_000 });
  }
  return url;
}

function allowPreviewRequest() {
  const now = Date.now();
  if (now - previewWindow.start > 60_000) previewWindow = { start: now, count: 0 };
  return ++previewWindow.count <= 240;
}

export function createServer(options = {}) {
  const config = {
    name: options.name ?? process.env.SERVER_NAME ?? 'Brinkgame Server',
    password: options.password ?? process.env.SERVER_PASSWORD ?? '',
    maxLobbies: Number(options.maxLobbies ?? process.env.MAX_LOBBIES ?? 50),
    webDir: options.webDir ?? process.env.WEB_DIR ?? path.resolve(here, '../../client/dist'),
  };
  const hub = new Hub(config);
  const webRoot = path.resolve(config.webDir);
  const hasWeb = fs.existsSync(path.join(webRoot, 'index.html'));

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
      return;
    }
    if (url.pathname === '/api/info') {
      res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(hub.info()));
      return;
    }
    // Facematch pictures: /fm/<lobby code>/<picture id>?k=<key of the lobby>. The key only goes to members of the lobby.
    const fmImage = url.pathname.match(/^\/fm\/([A-Za-z0-9]{1,8})\/([A-Za-z0-9_-]{1,24})$/);
    if (fmImage && (req.method === 'GET' || req.method === 'HEAD')) {
      const lobby = hub.lobbies.get(fmImage[1].toUpperCase());
      const found = lobby && url.searchParams.get('k') === lobby.fm.key ? lobby.fm.person(fmImage[2]) : null;
      // ?s=t is the small version for lists; pictures without one are served in full
      const person = found && url.searchParams.get('s') === 't' && found.thumb ? { mime: found.thumbMime, buf: found.thumb } : found;
      if (!person) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': person.mime,
        'Content-Length': person.buf.length,
        'Cache-Control': 'private, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      });
      res.end(req.method === 'HEAD' ? undefined : person.buf);
      return;
    }
    const sound = url.pathname.match(/^\/audio\/dz\/(\d{1,12})$/);
    if (sound && (req.method === 'GET' || req.method === 'HEAD')) {
      if (!allowPreviewRequest()) {
        res.writeHead(429, { 'Content-Type': 'text/plain' });
        res.end('zu viele Anfragen');
        return;
      }
      deezerPreview(sound[1]).then(
        (target) => {
          if (!target) {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            res.end('kein Ausschnitt');
            return;
          }
          res.writeHead(302, { Location: target, 'Cache-Control': 'no-store' });
          res.end();
        },
        () => {
          res.writeHead(502, { 'Content-Type': 'text/plain' });
          res.end('Ausschnitt nicht erreichbar');
        },
      );
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      res.end();
      return;
    }
    if (!hasWeb) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`${config.name} läuft. Verbinde dich mit der Brinkgame-App.`);
      return;
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(webRoot, `.${rel}`);
    if (file !== webRoot && !file.startsWith(webRoot + path.sep)) {
      res.writeHead(403);
      res.end();
      return;
    }
    fs.stat(file, (statErr, stat) => {
      if (statErr || !stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('not found');
        return;
      }
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] ?? 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
      });
      if (req.method === 'HEAD') res.end();
      else fs.createReadStream(file).pipe(res);
    });
  });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    hub.handleUpgrade(req, socket, head);
  });

  return {
    server,
    hub,
    config,
    listen(port = Number(process.env.PORT ?? 8787), host = process.env.HOST ?? '0.0.0.0') {
      return new Promise((resolve) => server.listen(port, host, () => resolve(server.address())));
    },
    close() {
      hub.close();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = createServer();
  app.listen().then((addr) => {
    console.log(`[brinkgame] ${app.config.name} hört auf Port ${addr.port}`);
    console.log(`[brinkgame] Passwort: ${app.config.password ? 'gesetzt' : 'keins'} · TURN: ${process.env.TURN_URLS ? 'konfiguriert' : 'nicht konfiguriert'}`);
  });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => app.close().then(() => process.exit(0)));
}
