// Message in a Bottle API, as one Supabase Edge Function.
// Every rule lives here: the browser can't touch the tables directly.
//
// Every caller is a Supabase Auth user: anonymous (one per browser) or
// linked to Google. Location arrives as a city and country signed by the
// site's /api/session function (see GEO_SECRET); no IP is ever stored.

import postgres from 'npm:postgres@3.4.5';
import { checkText, MAX_WORDS } from '../_shared/filter.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const GEO_SECRET = Deno.env.get('GEO_SECRET') || '';
const SITE_URLS = (Deno.env.get('SITE_URL') || 'http://localhost:5173')
  .split(',')
  .map((s) => s.trim().replace(/\/$/, ''))
  .filter(Boolean);

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3, idle_timeout: 20 });

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const HOLD_MS = 30 * MINUTE; // how long a fished bottle stays in someone's hands
const TICKET_MS = HOUR;      // how long a shelf-merge ticket lasts
const SEA_SIZE = 7;
const REPORTS_TO_HIDE = 3;
const REPORTS_PER_DAY = 30;
const SOMEWHERE = 'Somewhere out there';

type Profile = {
  id: string; city: string | null; country: string | null; hide_city: boolean;
  place_seen: boolean; suggested_google: boolean; tz: string;
};
type User = { id: string; anonymous: boolean };
type Ctx = { req: Request; tz: string; user: User; profile: Profile; body: Record<string, unknown> };
// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}
const fail = (status: number, code: string, message: string): never => {
  throw new HttpError(status, code, message);
};

// ---------- helpers ----------

function validTz(tz: unknown): string | null {
  if (typeof tz !== 'string' || tz.length > 64) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

function localDay(tz: string, t = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
}

/** How a place reads to other people. */
const where = (city?: string | null, country?: string | null) =>
  country ? (city ? `${city}, ${country}` : country) : SOMEWHERE;

/** The place to record on an opening or reply right now. */
const snapshot = (p: Profile) => ({ city: p.hide_city ? null : p.city, country: p.country });

const ms = (d: Date | null) => (d ? new Date(d).getTime() : null);

const sweep = () => sql`update bottles set status = 'sea', holder = null, held_until = null
  where status = 'held' and held_until < now()`;

async function usage(c: Ctx) {
  const today = localDay(c.tz);
  const [{ opened }] = await sql`select count(*)::int as opened from openings where user_id = ${c.user.id} and local_day = ${today}`;
  const [{ wrote }] = await sql`select count(*)::int as wrote from bottles where author = ${c.user.id} and local_day = ${today}`;
  return { today, opened: opened as number, wrote: wrote as number };
}

const isHolder = (b: Row, c: Ctx) => b.status === 'held' && b.holder === c.user.id;
const isKeeper = (b: Row, c: Ctx) => b.status === 'kept' && b.kept_by === c.user.id;

async function myReply(bottleId: string, c: Ctx) {
  const [r] = await sql`select body, created_at from replies where bottle_id = ${bottleId} and user_id = ${c.user.id} order by id limit 1`;
  return r ?? null;
}

async function iOpened(bottleId: string, c: Ctx) {
  const [r] = await sql`select 1 from openings where bottle_id = ${bottleId} and user_id = ${c.user.id} limit 1`;
  return !!r;
}

async function presentForReader(b: Row, c: Ctx) {
  const reply = await myReply(b.id, c);
  return {
    id: String(b.id),
    body: b.body,
    style: b.style,
    createdAt: ms(b.created_at),
    keptAt: ms(b.kept_at),
    reply: reply ? { body: reply.body, at: ms(reply.created_at) } : null,
  };
}

async function getBottle(id: unknown) {
  const n = Number(id);
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  const [b] = await sql`select * from bottles where id = ${n}`;
  return b ?? null;
}

async function sha256(text: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// ---------- location ----------

function fromB64url(s: string) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}

/** Reads a city and country signed by the site's /api/session function. */
async function readWhere(token: string | null): Promise<{ city: string | null; country: string | null } | null> {
  if (!token || !GEO_SECRET || token.length > 1000) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  try {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(GEO_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('HMAC', key, fromB64url(sig), new TextEncoder().encode(payload));
    if (!ok) return null;
    const data = JSON.parse(new TextDecoder().decode(fromB64url(payload)));
    if (typeof data.exp !== 'number' || data.exp * 1000 < Date.now()) return null;
    const text = (v: unknown) => (typeof v === 'string' && v.length >= 1 && v.length <= 80 ? v : null);
    return { city: text(data.city), country: text(data.country) };
  } catch {
    return null;
  }
}

// ---------- identity ----------

async function identify(req: Request): Promise<Ctx> {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token || token === ANON_KEY || token.split('.').length !== 3) fail(401, 'session', 'Please refresh the page.');
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}` } });
  if (!res.ok) fail(401, 'session', 'Please refresh the page.');
  const u = await res.json();
  const user: User = { id: u.id, anonymous: Boolean(u.is_anonymous) };

  const headerTz = validTz(req.headers.get('x-timezone'));
  const [profile] = await sql`insert into profiles (id, tz) values (${user.id}, ${headerTz || 'UTC'})
    on conflict (id) do update set id = excluded.id returning *`;

  let body: Record<string, unknown> = {};
  if (req.method === 'POST') {
    const text = await req.text();
    if (text.length > 16_000) fail(413, 'size', 'That letter is too heavy for a bottle.');
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        fail(400, 'json', 'Malformed request.');
      }
    }
  }
  return { req, tz: (profile as Profile).tz || 'UTC', user, profile: profile as Profile, body };
}

// ---------- routes ----------

function account(c: Ctx) {
  const p = c.profile;
  return {
    anonymous: c.user.anonymous,
    city: p.city,
    country: p.country,
    hideCity: p.hide_city,
    placeSeen: p.place_seen,
    shownAs: where(p.hide_city ? null : p.city, p.country),
  };
}

/** Who am I, what's left today. Also updates where and when they are. */
async function me(c: Ctx) {
  const place = await readWhere(c.req.headers.get('x-where'));
  const tz = validTz(c.req.headers.get('x-timezone'));
  const p = c.profile;
  // Keep the last known place if this visit couldn't be placed.
  if ((place?.country && (place.city !== p.city || place.country !== p.country)) || (tz && tz !== p.tz)) {
    const city = place?.country ? place.city : p.city;
    const country = place?.country ? place.country : p.country;
    const [row] = await sql`update profiles set city = ${city}, country = ${country}, tz = ${tz || p.tz}
      where id = ${c.user.id} returning *`;
    c.profile = row as Profile;
    c.tz = c.profile.tz;
  }
  const u = await usage(c);
  return { account: account(c), usage: { opened: u.opened > 0, wrote: u.wrote > 0, day: u.today }, maxWords: MAX_WORDS };
}

/** They've seen "Others may see you're in…", and chose whether to hide their city. */
async function privacy(c: Ctx) {
  const hide = c.body.hideCity === true;
  await sql.begin(async (tx) => {
    await tx`update profiles set hide_city = ${hide}, place_seen = true where id = ${c.user.id}`;
    if (hide) {
      // Hiding also takes the city off what they've already opened and written.
      await tx`update openings set city = null where user_id = ${c.user.id}`;
      await tx`update replies set city = null where user_id = ${c.user.id}`;
    }
  });
  c.profile = { ...c.profile, hide_city: hide, place_seen: true };
  return { account: account(c) };
}

function requirePlaceSeen(c: Ctx) {
  if (!c.profile.place_seen) fail(428, 'place', 'Before you begin, see how you’ll appear to others.');
}

async function sea(c: Ctx) {
  await sweep();
  const rows = await sql`
    select b.id, b.style,
      exists (select 1 from openings o where o.bottle_id = b.id and o.user_id = ${c.user.id}) as seen
    from bottles b
    where b.status = 'sea'
      and b.author is distinct from ${c.user.id}
      and not exists (select 1 from reports r where r.target_type = 'bottle' and r.target_id = b.id and r.reporter = ${c.user.id})
    order by seen asc, random()
    limit ${SEA_SIZE}`;
  return { bottles: rows.map((r) => ({ id: String(r.id), style: r.style })) };
}

async function fish(c: Ctx, id: string) {
  requirePlaceSeen(c);
  await sweep();
  const u = await usage(c);
  if (u.opened > 0) fail(429, 'limit', 'You’ve opened today’s bottle. The tide brings another after midnight.');
  const b = await getBottle(id);
  if (!b || b.status !== 'sea') fail(409, 'gone', 'That bottle drifted out of reach.');
  if (b!.author === c.user.id) fail(403, 'own', 'This one is yours. Let someone else find it.');

  const place = snapshot(c.profile);
  const claimed = await sql.begin(async (tx) => {
    const r = await tx`update bottles set status = 'held', holder = ${c.user.id}, held_until = ${new Date(Date.now() + HOLD_MS)}
      where id = ${b!.id} and status = 'sea' returning *`;
    if (!r.length) return null;
    await tx`insert into openings (bottle_id, user_id, city, country, local_day)
      values (${b!.id}, ${c.user.id}, ${place.city}, ${place.country}, ${u.today})`;
    return r[0];
  });
  if (!claimed) fail(409, 'gone', 'Someone else reached that bottle first.');
  return { bottle: await presentForReader(claimed!, c) };
}

async function giveBack(c: Ctx, id: string) {
  const b = await getBottle(id);
  if (!b) fail(404, 'missing', 'No such bottle.');
  if (!(isHolder(b!, c) || isKeeper(b!, c))) fail(409, 'not-yours', 'That bottle isn’t in your hands.');
  await sql`update bottles set status = 'sea', holder = null, held_until = null, kept_by = null, kept_at = null where id = ${b!.id}`;
  return { ok: true };
}

async function keep(c: Ctx, id: string) {
  const b = await getBottle(id);
  if (!b) fail(404, 'missing', 'No such bottle.');
  if (!isKeeper(b!, c)) {
    if (!isHolder(b!, c)) fail(409, 'not-yours', 'That bottle has drifted back out to sea.');
    await sql`update bottles set status = 'kept', kept_by = ${c.user.id}, kept_at = now(), holder = null, held_until = null
      where id = ${b!.id}`;
  }
  // After the first keep, gently offer Google, once.
  let suggestGoogle = false;
  if (c.user.anonymous && !c.profile.suggested_google) {
    suggestGoogle = true;
    await sql`update profiles set suggested_google = true where id = ${c.user.id}`;
  }
  return { bottle: await presentForReader((await getBottle(id))!, c), suggestGoogle };
}

async function reply(c: Ctx, id: string) {
  const b = await getBottle(id);
  if (!b) fail(404, 'missing', 'No such bottle.');
  if (!(isHolder(b!, c) || isKeeper(b!, c)) || !(await iOpened(b!.id, c))) {
    fail(409, 'not-yours', 'You can only reply to a bottle you’re holding or have kept.');
  }
  if (await myReply(b!.id, c)) fail(409, 'replied', 'You’ve already replied to this bottle.');
  const check = checkText(c.body.body);
  if (!check.ok) fail(400, 'content', check.message);
  const place = snapshot(c.profile);
  await sql`insert into replies (bottle_id, user_id, city, country, body)
    values (${b!.id}, ${c.user.id}, ${place.city}, ${place.country}, ${(check as { text: string }).text})`;
  return { bottle: await presentForReader(b!, c) };
}

async function write(c: Ctx) {
  requirePlaceSeen(c);
  const u = await usage(c);
  if (u.wrote > 0) fail(429, 'limit', 'You’ve sent today’s bottle. You can write another after midnight.');
  const check = checkText(c.body.body);
  if (!check.ok) fail(400, 'content', check.message);
  const style = crypto.getRandomValues(new Uint32Array(1))[0] % 1000;
  await sql`insert into bottles (author, body, style, local_day)
    values (${c.user.id}, ${(check as { text: string }).text}, ${style}, ${u.today})`;
  return { ok: true, style };
}

async function collected(c: Ctx) {
  const rows = await sql`select * from bottles where kept_by = ${c.user.id} and status = 'kept' order by kept_at desc`;
  return { bottles: await Promise.all(rows.map((b) => presentForReader(b, c))) };
}

async function written(c: Ctx) {
  const rows = await sql`select b.*, p.city as keeper_city, p.country as keeper_country, p.hide_city as keeper_hides
    from bottles b left join profiles p on p.id = b.kept_by
    where b.author = ${c.user.id} order by b.created_at desc`;
  const ids = rows.map((r) => r.id);
  const opens = ids.length ? await sql`select bottle_id, city, country, opened_at from openings where bottle_id in ${sql(ids)} order by opened_at` : [];
  const reps = ids.length ? await sql`select id, bottle_id, city, country, body, created_at from replies where bottle_id in ${sql(ids)} and not hidden order by created_at` : [];
  return {
    bottles: rows.map((b) => ({
      id: String(b.id),
      body: b.body,
      style: b.style,
      createdAt: ms(b.created_at),
      status: b.status === 'kept'
        ? `On a shelf in ${where(b.keeper_hides ? null : b.keeper_city, b.keeper_country)}`
        : b.status === 'hidden' ? 'Taken from the sea after reports' : 'At sea',
      openings: opens.filter((o) => o.bottle_id === b.id).map((o) => ({ where: where(o.city, o.country), at: ms(o.opened_at) })),
      replies: reps.filter((r) => r.bottle_id === b.id).map((r) => ({ id: String(r.id), where: where(r.city, r.country), body: r.body, at: ms(r.created_at) })),
    })),
  };
}

async function report(c: Ctx) {
  const { type, id, reason } = c.body as Record<string, unknown>;
  const note = typeof reason === 'string' ? reason.slice(0, 300) : null;
  const [{ n: today }] = await sql`select count(*)::int as n from reports where reporter = ${c.user.id} and created_at > now() - interval '1 day'`;
  if (today >= REPORTS_PER_DAY) fail(429, 'rate', 'Thank you. We’ve received your reports.');

  if (type === 'bottle') {
    const b = await getBottle(id);
    if (!b) fail(404, 'missing', 'No such bottle.');
    if (!(isHolder(b!, c) || isKeeper(b!, c) || (await iOpened(b!.id, c)))) fail(403, 'not-yours', 'You can only report a letter you’ve read.');
    await sql.begin(async (tx) => {
      await tx`insert into reports (target_type, target_id, reporter, reason) values ('bottle', ${b!.id}, ${c.user.id}, ${note})
        on conflict do nothing`;
      const [{ n }] = await tx`select count(*)::int as n from reports where target_type = 'bottle' and target_id = ${b!.id}`;
      if (n >= REPORTS_TO_HIDE) {
        await tx`update bottles set status = 'hidden', holder = null, held_until = null, kept_by = null, kept_at = null where id = ${b!.id}`;
      } else if (isHolder(b!, c) || isKeeper(b!, c)) {
        await tx`update bottles set status = 'sea', holder = null, held_until = null, kept_by = null, kept_at = null where id = ${b!.id}`;
      }
    });
    return { ok: true };
  }

  if (type === 'reply') {
    const [r] = await sql`select r.id, b.author from replies r join bottles b on b.id = r.bottle_id where r.id = ${Number(id) || 0}`;
    if (!r || r.author !== c.user.id) fail(403, 'not-yours', 'You can only report replies to your own letters.');
    await sql`insert into reports (target_type, target_id, reporter, reason) values ('reply', ${r.id}, ${c.user.id}, ${note})
      on conflict do nothing`;
    await sql`update replies set hidden = true where id = ${r.id}`;
    return { ok: true };
  }

  fail(400, 'type', 'Unknown report.');
}

// ---------- moving a device's shelf to a Google account ----------

/**
 * Step 1, as this device's anonymous user: a one-time ticket proving the
 * caller owns this shelf. The browser keeps it while it signs in to Google.
 */
async function mergeStart(c: Ctx) {
  if (!c.user.anonymous) fail(400, 'not-anonymous', 'This shelf is already saved with Google.');
  const ticket = [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, '0')).join('');
  await sql.begin(async (tx) => {
    await tx`delete from merge_tickets where user_id = ${c.user.id} or expires_at < now()`;
    await tx`insert into merge_tickets (token_hash, user_id, expires_at)
      values (${await sha256(ticket)}, ${c.user.id}, ${new Date(Date.now() + TICKET_MS)})`;
  });
  return { ticket };
}

/**
 * Step 2, as the Google account: move everything from the anonymous shelf
 * here. Daily limits can't be dodged this way: today's openings and bottles
 * move too, so they still count.
 */
async function mergeFinish(c: Ctx) {
  if (c.user.anonymous) fail(400, 'anonymous', 'Please sign in with Google first.');
  const ticket = typeof c.body.ticket === 'string' ? c.body.ticket : '';
  if (!/^[a-f0-9]{64}$/.test(ticket)) fail(400, 'ticket', 'That link has expired.');
  const [t] = await sql`delete from merge_tickets where token_hash = ${await sha256(ticket)} and expires_at > now() returning user_id`;
  if (!t) fail(410, 'ticket', 'That took too long, so this device’s bottles stayed where they were.');
  const from = t.user_id as string;
  const to = c.user.id;
  if (from === to) return { moved: 0 };
  const [src] = await sql`select is_anonymous from auth.users where id = ${from}`;
  if (!src?.is_anonymous) fail(409, 'ticket', 'Those bottles already belong to a saved shelf.');

  const moved = await sql.begin(async (tx) => {
    const a = await tx`update bottles set author = ${to} where author = ${from} returning id`;
    const k = await tx`update bottles set kept_by = ${to} where kept_by = ${from} returning id`;
    await tx`update bottles set holder = ${to} where holder = ${from}`;
    // Nobody keeps or holds their own bottle: those go back to sea.
    await tx`update bottles set status = 'sea', holder = null, held_until = null, kept_by = null, kept_at = null
      where author = ${to} and (kept_by = ${to} or holder = ${to})`;
    await tx`update openings set user_id = ${to} where user_id = ${from}`;
    await tx`update replies set user_id = ${to} where user_id = ${from}`;
    await tx`delete from reports r where r.reporter = ${from} and exists (
      select 1 from reports s where s.reporter = ${to} and s.target_type = r.target_type and s.target_id = r.target_id)`;
    await tx`update reports set reporter = ${to} where reporter = ${from}`;
    await tx`update profiles t set
        city = coalesce(t.city, f.city), country = coalesce(t.country, f.country),
        hide_city = t.hide_city or f.hide_city, place_seen = t.place_seen or f.place_seen, suggested_google = true
      from profiles f where t.id = ${to} and f.id = ${from}`;
    await tx`delete from profiles where id = ${from}`;
    return a.length + k.length;
  });

  // The empty anonymous user is no longer needed.
  if (SERVICE_KEY) {
    await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${from}`, {
      method: 'DELETE',
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
    }).catch(() => {});
  }
  return { moved };
}

// ---------- router ----------

type Handler = (c: Ctx, id: string) => Promise<unknown>;
const ROUTES: [string, RegExp, Handler][] = [
  ['GET', /^\/me$/, me],
  ['POST', /^\/privacy$/, privacy],
  ['GET', /^\/sea$/, sea],
  ['POST', /^\/bottles$/, write],
  ['POST', /^\/bottles\/(\d+)\/fish$/, fish],
  ['POST', /^\/bottles\/(\d+)\/return$/, giveBack],
  ['POST', /^\/bottles\/(\d+)\/keep$/, keep],
  ['POST', /^\/bottles\/(\d+)\/reply$/, reply],
  ['GET', /^\/shelf\/collected$/, collected],
  ['GET', /^\/shelf\/written$/, written],
  ['POST', /^\/report$/, report],
  ['POST', /^\/merge\/start$/, mergeStart],
  ['POST', /^\/merge\/finish$/, mergeFinish],
];

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') || '';
  const allowed = SITE_URLS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    'Access-Control-Allow-Origin': allowed ? origin : SITE_URLS[0],
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-timezone, x-where',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

let lastPrune = 0;

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const json = (status: number, data: unknown) =>
    new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

  try {
    const path = new URL(req.url).pathname.replace(/^.*?\/api(?=\/|$)/, '') || '/';
    const route = ROUTES.find(([method, re]) => method === req.method && re.test(path));
    if (!route) return json(404, { error: 'missing', message: 'Not found.' });
    const ctx = await identify(req);
    const id = path.match(route[1])?.[1] ?? '';
    const result = await route[2](ctx, id);
    if (Date.now() - lastPrune > HOUR) {
      lastPrune = Date.now();
      sql`delete from merge_tickets where expires_at < now()`.catch(() => {});
    }
    return json(200, result);
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.code, message: err.message });
    console.error(err);
    return json(500, { error: 'server', message: 'Something went wrong at sea. Please try again.' });
  }
});
