import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { accessToken, whereHeader } from './auth.js';

export const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const BASE = `${SUPABASE_URL}/functions/v1/api`;

async function headers() {
  const token = await accessToken();
  const where = whereHeader();
  return {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'X-Timezone': TZ,
    ...(where ? { 'X-Where': where } : {}),
  };
}

export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: await headers(),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    const err = new Error('The sea is out of reach right now. Please check your connection.');
    err.code = 'network';
    throw err;
  }
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    const err = new Error(data.message || 'Something went wrong at sea. Please try again.');
    err.code = data.error;
    err.status = res.status;
    throw err;
  }
  return data;
}

/** Fire-and-forget, for returning a bottle while the page is closing. */
export function beacon(path) {
  headers()
    .then((h) => fetch(BASE + path, { method: 'POST', keepalive: true, headers: h }))
    .catch(() => {});
}

export function countWords(text) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function localDay(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
