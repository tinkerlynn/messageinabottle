// A tiny static server for previewing the site locally (no dependencies).
// In production the same files are served by a static host such as
// Cloudflare Pages or Netlify, which read public/_headers.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..', 'public');
const PORT = Number(process.env.PORT) || 5173;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
};

// Reuse the production headers, also allowing a local Supabase on 127.0.0.1.
const headerFile = await fs.readFile(path.join(ROOT, '_headers'), 'utf8');
const headers = Object.fromEntries(
  headerFile.split('\n').filter((l) => /^\s+\S+:/.test(l)).map((l) => {
    const i = l.indexOf(':');
    return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
  }),
);
headers['Content-Security-Policy'] = headers['Content-Security-Policy']
  .replace('connect-src', 'connect-src http://127.0.0.1:54321 http://localhost:54321');

http.createServer(async (req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(ROOT, path.normalize(p));
  if (!file.startsWith(ROOT) || path.basename(file) === '_headers') {
    res.writeHead(404).end('Not found');
    return;
  }
  try {
    const body = await fs.readFile(file);
    res.writeHead(200, { ...headers, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404, headers).end('Not found');
  }
}).listen(PORT, () => console.log(`Previewing on http://localhost:${PORT}`));
