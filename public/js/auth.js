// Sessions. Every browser gets an anonymous Supabase user on its first
// visit, so there's nothing to sign up for. The refresh token lives in a
// long-lived httpOnly cookie kept by /api/session; the short-lived access
// token stays in memory. Google can be added later to keep the shelf safe.

import { SUPABASE_URL, SUPABASE_ANON_KEY, TURNSTILE_SITE_KEY } from './config.js';

let session = null; // { access_token, expires_at }
let whereToken = null;
let refreshing = null;

const MERGE_KEY = 'mib_merge';
const OAUTH_KEY = 'mib_oauth';

export const whereHeader = () => whereToken;

async function sessionApi(method, body, token) {
  const res = await fetch('/api/session', {
    method,
    credentials: 'same-origin',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (data.where) whereToken = data.where.token;
  if (!res.ok) throw new Error('The shore is out of reach right now. Please check your connection.');
  return data;
}

function fromTokens(d) {
  return {
    access_token: d.access_token,
    expires_at: Number(d.expires_at) || Math.floor(Date.now() / 1000) + (Number(d.expires_in) || 3600),
  };
}

async function keep(tokens) {
  await sessionApi('POST', { action: 'store', refresh_token: tokens.refresh_token });
  session = fromTokens(tokens);
}

// ---------- Turnstile ----------

let turnstileLoaded = null;

function loadTurnstile() {
  turnstileLoaded ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => resolve(window.turnstile);
    s.onerror = () => reject(new Error('We couldn’t check this browser. Please refresh the page.'));
    document.head.append(s);
  });
  return turnstileLoaded;
}

/** A Turnstile token. Usually invisible; shows a box only if it must. */
async function humanCheck() {
  if (!TURNSTILE_SITE_KEY) return undefined;
  const turnstile = await loadTurnstile();
  const box = document.getElementById('turnstile');
  box.hidden = false;
  try {
    return await new Promise((resolve, reject) => {
      turnstile.render(box.querySelector('.turnstile-slot'), {
        sitekey: TURNSTILE_SITE_KEY,
        action: 'anonymous-signin',
        appearance: 'interaction-only',
        callback: resolve,
        'error-callback': () => reject(new Error('We couldn’t check this browser. Please refresh the page.')),
        'expired-callback': () => reject(new Error('That took a while. Please refresh the page.')),
      });
    });
  } finally {
    box.hidden = true;
  }
}

async function signInAnonymously() {
  const captcha = await humanCheck();
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: {}, ...(captcha ? { gotrue_meta_security: { captcha_token: captcha } } : {}) }),
    });
  } catch {
    throw new Error('The shore is out of reach right now. Please check your connection.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(res.status === 429
      ? 'Lots of new visitors from here just now. Please try again in a little while.'
      : 'We couldn’t open your shelf just now. Please refresh the page.');
  }
  await keep(data);
}

// ---------- coming back from Google ----------

/** Reads (and tidies away) what Supabase put in the URL after Google. */
function readReturn() {
  const hash = new URLSearchParams(location.hash.slice(1));
  const query = new URLSearchParams(location.search);
  const get = (k) => hash.get(k) || query.get(k);
  const kind = sessionStorage.getItem(OAUTH_KEY);
  if (!get('access_token') && !get('error')) return null;
  sessionStorage.removeItem(OAUTH_KEY);
  history.replaceState(null, '', location.pathname);
  if (get('error')) return { kind, error: get('error_code') || get('error'), message: get('error_description') };
  return {
    kind,
    tokens: {
      access_token: get('access_token'),
      refresh_token: get('refresh_token'),
      expires_at: get('expires_at'),
      expires_in: get('expires_in'),
    },
  };
}

/**
 * Gets this browser a session, one way or another. Returns what happened
 * on the way back from Google, if anything:
 *   { kind: 'link' | 'signin', ok: true }  or  { kind, error, message }
 */
export async function startSession() {
  const back = readReturn();
  if (back?.tokens?.access_token && back.tokens.refresh_token) {
    await keep(back.tokens);
    return { kind: back.kind, ok: true };
  }
  const got = await sessionApi('GET');
  if (got.session) session = got.session;
  else await signInAnonymously();
  return back;
}

/** A valid access token, refreshed through the cookie when close to expiry. */
export async function accessToken() {
  if (session && session.expires_at * 1000 - Date.now() > 60_000) return session.access_token;
  refreshing ||= sessionApi('GET')
    .then(async (d) => {
      if (d.session) session = d.session;
      else await signInAnonymously();
    })
    .finally(() => {
      refreshing = null;
    });
  await refreshing;
  return session?.access_token ?? null;
}

// ---------- Google ----------

const home = () => `${location.origin}/`;

/** Adds Google to this browser's anonymous user, keeping everything on it. */
export async function linkGoogle() {
  const token = await accessToken();
  const url = `${SUPABASE_URL}/auth/v1/user/identities/authorize?provider=google&skip_http_redirect=true&redirect_to=${encodeURIComponent(home())}`;
  const res = await fetch(url, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.url) throw new Error('Google isn’t available just now. Please try again later.');
  sessionStorage.setItem(OAUTH_KEY, 'link');
  location.assign(data.url);
}

/** Signs in to a Google account that already has a shelf. */
export function signInWithGoogle() {
  sessionStorage.setItem(OAUTH_KEY, 'signin');
  location.assign(`${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(home())}`);
}

export const saveMergeTicket = (ticket) => localStorage.setItem(MERGE_KEY, JSON.stringify({ ticket, at: Date.now() }));

export function takeMergeTicket() {
  const raw = localStorage.getItem(MERGE_KEY);
  localStorage.removeItem(MERGE_KEY);
  try {
    const { ticket, at } = JSON.parse(raw);
    return Date.now() - at < 60 * 60 * 1000 ? ticket : null;
  } catch {
    return null;
  }
}

/** Forgets this browser's session. The next visit starts a fresh shelf. */
export async function signOut() {
  const token = session?.access_token;
  session = null;
  await sessionApi('POST', { action: 'signout' }, token).catch(() => {});
}
