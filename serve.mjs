#!/usr/bin/env node
/**
 * Крошечный статический сервер для гида (без зависимостей).
 *   node serve.mjs [порт]
 * По умолчанию http://localhost:5173
 */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));

// Порт: первый аргумент, который является числом 1–65535. Всё остальное
// (в том числе случайно скопированный комментарий вроде «# → http://…»,
// который npm передаёт скрипту как аргументы) игнорируем и берём 5173.
function pickPort() {
  const args = process.argv.slice(2);
  for (const a of args) {
    if (/^\d{1,5}$/.test(a)) {
      const n = Number(a);
      if (n >= 1 && n <= 65535) return n;
    }
  }
  const env = Number(process.env.PORT);
  if (Number.isInteger(env) && env >= 1 && env <= 65535) return env;
  return 5173;
}
const PORT = pickPort();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    let p = decodeURIComponent(u.pathname);
    if (p === '/' || p === '') p = '/index.html';
    const file = normalize(join(ROOT, p));
    if (!file.startsWith(ROOT)) { res.writeHead(403); res.end('Forbidden'); return; }
    const data = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch (e) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Время приключений — гид: http://localhost:${PORT}`);
});
