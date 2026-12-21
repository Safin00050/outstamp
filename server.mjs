import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLocalEnv } from './lib/env.mjs';
import { handleApiRequest } from './lib/app.mjs';

loadLocalEnv();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp'
};

function serveStaticFile(req, res) {
  const parsed = new URL(req.url || '/', `http://${req.headers?.host || 'localhost'}`);
  let relPath = decodeURIComponent(parsed.pathname);
  if (relPath === '/' || relPath === '') relPath = '/index.html';

  const safePath = path.normalize(path.join(PUBLIC_DIR, relPath));
  if (!safePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
    const fallback = path.join(PUBLIC_DIR, 'index.html');
    if (fs.existsSync(fallback)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(fs.readFileSync(fallback));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const ext = path.extname(safePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl = ext === '.png' || ext === '.jpg' || ext === '.svg' ? 'public, max-age=3600' : 'no-cache';

  res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': cacheControl });
  res.end(fs.readFileSync(safePath));
}

export async function requestListener(req, res) {
  try {
    const pathname = new URL(req.url || '/', `http://${req.headers?.host || 'localhost'}`).pathname;
    if (pathname.startsWith('/api/')) {
      const handled = await handleApiRequest(req, res);
      if (!handled && !res.headersSent) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'API route not found' }));
      }
      return;
    }
    serveStaticFile(req, res);
  } catch (err) {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    }
    res.end(JSON.stringify({ ok: false, error: err?.message || 'Internal server error' }));
  }
}

const server = http.createServer(requestListener);
const PORT = Number(process.env.PORT || 4322);
const HOST = process.env.HOST || '127.0.0.1';

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (!process.env.VERCEL && isMain) {
  server.listen(PORT, HOST, () => {
    console.log(`Outstamp running at http://${HOST}:${PORT}`);
  });
}

export default server;
