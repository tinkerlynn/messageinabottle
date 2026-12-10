// Sign-in, sign-out and password reset, using Supabase Auth's REST API
// directly so there's no third-party script to load.

import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const KEY = 'mib_session';
let session = load();
let refreshing = null;

function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

function save(s) {
  session = s;
  if (s) localStorage.setItem(KEY, JSON.stringify(s));
  else localStorage.removeItem(KEY);
}

function friendly(data) {
  const m = String(data.msg || data.error_description || data.message || '');
  if (/invalid login|invalid credentials/i.test(m)) return 'That email and password don’t match.';
  if (/not confirmed/i.test(m)) return 'Please confirm your email first. Look for a link from us in your inbox.';
  if (/rate limit|too many/i.test(m)) return 'Too many tries. Please wait a few minutes.';
  if (/should be different/i.test(m)) return 'Please choose a password you haven’t used here before.';
  if (/password/i.test(m)) return m;
  return 'Something went wrong. Please try again.';
}

async function gotrue(path, { method = 'POST', body, token } = {}) {
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/auth/v1${path}`, {
      method,
      headers: {
        apikey: SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('The shore is out of reach right now. Please check your connection.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(friendly(data));
  return data;
}

function fromTokens(d) {
  return {
    access_token: d.access_token,
    refresh_token: d.refresh_token,
    expires_at: Number(d.expires_at) || Math.floor(Date.now() / 1000) + (Number(d.expires_in) || 3600),
  };
}

export const hasSession = () => Boolean(session);

export function setSession(tokens) {
  save(fromTokens(tokens));
}

export async function signIn(email, password) {
  const d = await gotrue('/token?grant_type=password', { body: { email: email.trim().toLowerCase(), password } });
  save(fromTokens(d));
}

export async function signOut() {
  const token = session?.access_token;
  save(null);
  if (token) await gotrue('/logout', { token }).catch(() => {});
}

/** A valid access token, refreshed when close to expiry, or null for guests. */
export async function accessToken() {
  if (!session) return null;
  if (session.expires_at * 1000 - Date.now() > 60_000) return session.access_token;
  refreshing ||= gotrue('/token?grant_type=refresh_token', { body: { refresh_token: session.refresh_token } })
    .then((d) => save(fromTokens(d)))
    .catch(() => save(null))
    .finally(() => {
      refreshing = null;
    });
  await refreshing;
  return session?.access_token ?? null;
}

export async function requestPasswordReset(email) {
  const to = encodeURIComponent(`${location.origin}/`);
  await gotrue(`/recover?redirect_to=${to}`, { body: { email: email.trim().toLowerCase() } });
}

export async function updatePassword(password) {
  const token = await accessToken();
  if (!token) throw new Error('That reset link has expired. Please ask for a new one.');
  await gotrue('/user', { method: 'PUT', body: { password }, token });
}

/**
 * Email links (confirm sign-up, reset password) land back here with tokens
 * in the URL hash. Store the session and tidy the address bar.
 */
export function consumeEmailLink() {
  if (!location.hash || location.hash.length < 2) return { type: null, error: null };
  const h = new URLSearchParams(location.hash.slice(1));
  const type = h.get('type');
  const error = h.get('error_description');
  if (h.get('access_token')) {
    save(fromTokens({
      access_token: h.get('access_token'),
      refresh_token: h.get('refresh_token'),
      expires_at: h.get('expires_at'),
      expires_in: h.get('expires_in'),
    }));
  }
  history.replaceState(null, '', location.pathname + location.search);
  return { type, error };
}
