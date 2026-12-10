// /api/session: a Vercel Function that keeps each browser's Supabase session
// in a long-lived, httpOnly cookie, and reads the visitor's city and country
// from Vercel's geolocation headers.
//
//   GET  -> refresh the session from the cookie (if any)
//   POST {action: 'store', refresh_token} -> remember a session made in the browser
//   POST {action: 'signout'} -> forget it
//
// Every response also carries `where`: the city and country, signed with
// GEO_SECRET so the Supabase function can trust them. The IP address itself
// is never stored or passed on.
//
// Environment: SUPABASE_URL, SUPABASE_ANON_KEY, GEO_SECRET.

const COOKIE = 'mib_rt';
const MAX_AGE = 400 * 24 * 60 * 60; // the longest browsers allow
const WHERE_TTL = 15 * 60;          // seconds a signed location stays valid
const TOKEN_RE = /^[A-Za-z0-9._-]{8,512}$/;

const env = (k) => process.env[k] || '';

// ---------- location ----------

const b64url = (bytes) => Buffer.from(bytes).toString('base64url');

async function sign(text, secret) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text))));
}

function tidy(value) {
  if (!value) return null;
  let s = value;
  try {
    s = decodeURIComponent(value);
  } catch {
    /* use as is */
  }
  s = s.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim();
  return s && s.length <= 80 ? s : null;
}

function countryName(code) {
  if (!/^[A-Z]{2}$/.test(code || '') || code === 'XX' || code === 'T1') return null;
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'region' }).of(code);
    return name && name !== code ? name : null;
  } catch {
    return null;
  }
}

/** City and country from Vercel's headers, signed. Null fields if unknown. */
async function signedWhere(request) {
  const country = countryName(request.headers.get('x-vercel-ip-country'));
  const city = country ? tidy(request.headers.get('x-vercel-ip-city')) : null;
  const secret = env('GEO_SECRET');
  if (!secret) return { city: null, country: null, token: null };
  const payload = b64url(new TextEncoder().encode(JSON.stringify({ city, country, exp: Math.floor(Date.now() / 1000) + WHERE_TTL })));
  return { city, country, token: `${payload}.${await sign(payload, secret)}` };
}

// ---------- cookies ----------

function readCookie(request) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return v.join('=');
  }
  return null;
}

function cookie(request, value) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  const age = value ? MAX_AGE : 0;
  return `${COOKIE}=${value || ''}; Path=/api/session; Max-Age=${age}; HttpOnly; SameSite=Lax${secure}`;
}

function json(data, status = 200, setCookie = null) {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  if (setCookie) headers['Set-Cookie'] = setCookie;
  return new Response(JSON.stringify(data), { status, headers });
}

// ---------- Supabase ----------

async function refresh(refreshToken) {
  try {
    const res = await fetch(`${env('SUPABASE_URL')}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: { apikey: env('SUPABASE_ANON_KEY'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    if (!res.ok) return { ok: false, gone: res.status >= 400 && res.status < 500 };
    return { ok: true, data: await res.json() };
  } catch {
    return { ok: false, gone: false };
  }
}

const publicSession = (d) => ({
  access_token: d.access_token,
  expires_at: Number(d.expires_at) || Math.floor(Date.now() / 1000) + (Number(d.expires_in) || 3600),
});

// ---------- handlers ----------

export async function GET(request) {
  const where = await signedWhere(request);
  const rt = readCookie(request);
  if (!rt || !TOKEN_RE.test(rt)) return json({ session: null, where });
  const r = await refresh(rt);
  if (!r.ok) {
    // A refused token is gone for good; a network problem might pass.
    return r.gone ? json({ session: null, where }, 200, cookie(request, null)) : json({ error: 'offline', where }, 503);
  }
  return json({ session: publicSession(r.data), where }, 200, cookie(request, r.data.refresh_token));
}

export async function POST(request) {
  // Only this site may change its own session.
  const origin = request.headers.get('origin');
  if (!origin || origin !== new URL(request.url).origin) return json({ error: 'origin' }, 403);

  let body = {};
  try {
    body = await request.json();
  } catch {
    return json({ error: 'json' }, 400);
  }
  const where = await signedWhere(request);

  if (body.action === 'store') {
    const rt = body.refresh_token;
    if (typeof rt !== 'string' || !TOKEN_RE.test(rt)) return json({ error: 'token' }, 400);
    return json({ ok: true, where }, 200, cookie(request, rt));
  }

  if (body.action === 'signout') {
    const auth = request.headers.get('authorization');
    if (auth) {
      await fetch(`${env('SUPABASE_URL')}/auth/v1/logout?scope=local`, {
        method: 'POST',
        headers: { apikey: env('SUPABASE_ANON_KEY'), Authorization: auth },
      }).catch(() => {});
    }
    return json({ ok: true, where }, 200, cookie(request, null));
  }

  return json({ error: 'action' }, 400);
}
