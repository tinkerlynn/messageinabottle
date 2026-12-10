// A small local preview of the Vercel site (no dependencies): serves
// public/ with the headers from vercel.json, and runs api/session.js.
//
// Vercel's geolocation headers don't exist locally. Set DEV_CITY and
// DEV_COUNTRY (a two-letter code, e.g. PT) to pretend to be somewhere;
// leave them unset to see "Somewhere out there".
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as session from '../api/session.js';

const ROOT = path.join(import.meta.dirname, '..', 'public');
const PORT = Number(process.env.PORT) || 5173;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
};

// Reuse the production headers, also allowing a local Supabase on port 54321.
const vercel = JSON.parse(await fs.readFile(path.join(import.meta.dirname, '..', 'vercel.json'), 'utf8'));
const headers = Object.fromEntries(vercel.headers[0].headers.map((h) => [h.key, h.value]));
delete headers['Strict-Transport-Security'];
headers['Content-Security-Policy'] = headers['Content-Security-Policy']
  .replace('connect-src', 'connect-src http://127.0.0.1:54321 http://localhost:54321');

async function runSession(req, res) {
  const handler = session[req.method];
  if (!handler) return res.writeHead(405).end();
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const h = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') h.set(k, v);
  if (process.env.DEV_COUNTRY) h.set('x-vercel-ip-country', process.env.DEV_COUNTRY);
  if (process.env.DEV_CITY) h.set('x-vercel-ip-city', encodeURIComponent(process.env.DEV_CITY));
  const request = new Request(`http://localhost:${PORT}${req.url}`, {
    method: req.method, headers: h, body: chunks.length ? Buffer.concat(chunks) : undefined,
  });
  const response = await handler(request);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/session') {
    runSession(req, res).catch((err) => {
      console.error(err);
      res.writeHead(500).end();
    });
    return;
  }
  let p = decodeURIComponent(url.pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(ROOT, path.normalize(p));
  if (!file.startsWith(ROOT)) {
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
