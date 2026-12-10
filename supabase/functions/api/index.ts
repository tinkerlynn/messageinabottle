// Message in a Bottle API, as one Supabase Edge Function.
// Every rule lives here: the browser can't touch the tables directly.

import postgres from 'npm:postgres@3.4.5';
import { checkText, MAX_WORDS } from '../_shared/filter.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SITE_URLS = (Deno.env.get('SITE_URL') || 'http://localhost:5173')
  .split(',')
  .map((s) => s.trim().replace(/\/$/, ''))
  .filter(Boolean);

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3, idle_timeout: 20 });

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const HOLD_MS = 30 * MINUTE;      // how long a fished bottle stays in someone's hands
const PENDING_KEEP_MS = 48 * HOUR; // how long a bottle waits while its finder confirms their email
const SEA_SIZE = 7;
const REPORTS_TO_HIDE = 3;
const PASSING_VISITOR = 'A passing visitor';
const GUEST_IP_LIMITS = { open: 6, write: 6, reply: 6 };

type Profile = { id: string; city: string; country: string; tz: string; pending_bottle: string | null; pending_guest: string | null };
type User = { id: string; email: string };
type Ctx = { req: Request; ip: string; guest: string; tz: string; user: User | null; profile: Profile | null; body: Record<string, unknown> };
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

const where = (city?: string | null, country?: string | null) => (city && country ? `${city}, ${country}` : PASSING_VISITOR);
const ms = (d: Date | null) => (d ? new Date(d).getTime() : null);
const uid = (c: Ctx) => c.user?.id ?? '00000000-0000-0000-0000-000000000000';

async function ipCount(ip: string, kind: string, windowMs: number) {
  const [{ n }] = await sql`select count(*)::int as n from rate_events
    where ip = ${ip} and kind = ${kind} and at > ${new Date(Date.now() - windowMs)}`;
  return n as number;
}
const logEvent = (ip: string, kind: string) => sql`insert into rate_events (ip, kind) values (${ip}, ${kind})`;

const sweep = () => sql`update bottles set status = 'sea', holder_user = null, holder_guest = null, held_until = null
  where status = 'held' and held_until < now()`;

async function usage(c: Ctx) {
  const today = localDay(c.tz);
  // An account also counts what this browser did as a guest earlier today.
  const [{ opened }] = await sql`select count(*)::int as opened from openings
    where (user_id = ${uid(c)} or guest = ${c.guest}) and local_day = ${today}`;
  const [{ wrote }] = await sql`select count(*)::int as wrote from bottles
    where (author_user = ${uid(c)} or author_guest = ${c.guest}) and local_day = ${today}`;
  return { today, opened: opened as number, wrote: wrote as number };
}

const isAuthor = (b: Row, c: Ctx) => (c.user && b.author_user === c.user.id) || b.author_guest === c.guest;
const isHolder = (b: Row, c: Ctx) => b.status === 'held' && ((c.user && b.holder_user === c.user.id) || b.holder_guest === c.guest);
const isKeeper = (b: Row, c: Ctx) => b.status === 'kept' && !!c.user && b.kept_by === c.user.id;
const reporterKey = (c: Ctx) => (c.user ? `u:${c.user.id}` : `g:${c.guest}`);

async function myReply(bottleId: string, c: Ctx) {
  const [r] = await sql`select body, created_at from replies
    where bottle_id = ${bottleId} and (guest = ${c.guest} or user_id = ${uid(c)}) order by id limit 1`;
  return r ?? null;
}

async function iOpened(bottleId: string, c: Ctx) {
  const [r] = await sql`select 1 from openings where bottle_id = ${bottleId} and (guest = ${c.guest} or user_id = ${uid(c)}) limit 1`;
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

function requireAccount(c: Ctx) {
  if (!c.user || !c.profile) fail(401, 'account', 'You’ll need a shelf of your own for that.');
}

async function keepFor(b: Row, userId: string, profile: Profile, guest: string) {
  await sql.begin(async (tx) => {
    await tx`update bottles set status = 'kept', kept_by = ${userId}, kept_at = now(),
      holder_user = null, holder_guest = null, held_until = null where id = ${b.id}`;
    await tx`update openings set user_id = ${userId}, city = ${profile.city}, country = ${profile.country}
      where bottle_id = ${b.id} and guest = ${guest} and user_id is null`;
    await tx`update replies set user_id = ${userId}, city = ${profile.city}, country = ${profile.country}
      where bottle_id = ${b.id} and guest = ${guest} and user_id is null`;
  });
}

// ---------- identity ----------

async function identify(req: Request): Promise<Ctx> {
  const guestHeader = req.headers.get('x-guest-id') || '';
  if (!/^[a-f0-9]{32}$/.test(guestHeader)) fail(400, 'guest', 'Please refresh the page.');
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';

  let user: User | null = null;
  let profile: Profile | null = null;
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (token && token !== ANON_KEY && token.split('.').length === 3) {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}` } });
    if (res.ok) {
      const u = await res.json();
      user = { id: u.id, email: u.email };
      const [p] = await sql`select * from profiles where id = ${u.id}`;
      profile = (p as Profile) ?? null;
    }
  }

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
  const tz = profile?.tz || validTz(req.headers.get('x-timezone')) || 'UTC';
  return { req, ip, guest: guestHeader, tz, user, profile, body };
}

// ---------- routes ----------

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const PLACE_RE = /^[\p{L}\p{M}][\p{L}\p{M} .'’()&-]{0,59}$/u;
const clean = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');

async function me(c: Ctx) {
  let justKept = null;
  // A finder who confirmed their email: put their bottle on the shelf now,
  // even if they confirmed on another device.
  if (c.user && c.profile?.pending_bottle) {
    const b = await getBottle(c.profile.pending_bottle);
    if (b && b.status === 'held' && b.holder_guest === c.profile.pending_guest) {
      await keepFor(b, c.user.id, c.profile, c.profile.pending_guest!);
      justKept = await presentForReader({ ...b, kept_at: new Date() }, { ...c, guest: c.profile.pending_guest! });
    }
    await sql`update profiles set pending_bottle = null, pending_guest = null where id = ${c.user.id}`;
  }
  const u = await usage(c);
  return {
    user: c.user ? { email: c.user.email, city: c.profile?.city ?? null, country: c.profile?.country ?? null } : null,
    needsProfile: Boolean(c.user && !c.profile),
    usage: { opened: u.opened > 0, wrote: u.wrote > 0, day: u.today },
    maxWords: MAX_WORDS,
    justKept,
  };
}

function placeFrom(body: Record<string, unknown>) {
  const city = clean(body.city);
  const country = clean(body.country);
  if (!PLACE_RE.test(city)) fail(400, 'city', 'Please enter your city.');
  if (!PLACE_RE.test(country)) fail(400, 'country', 'Please choose your country.');
  return { city, country };
}

async function signup(c: Ctx) {
  const { email, password, tz, pendingBottle, redirectTo } = c.body as Record<string, string>;
  if ((await ipCount(c.ip, 'signup', DAY)) >= 5) fail(429, 'rate', 'Too many new shelves from here today. Please try tomorrow.');
  if (typeof email !== 'string' || !EMAIL_RE.test(email.trim())) fail(400, 'email', 'Please enter a valid email.');
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) fail(400, 'password', 'Passwords need at least 8 characters.');
  const { city, country } = placeFrom(c.body);
  await logEvent(c.ip, 'signup');

  const origin = SITE_URLS.find((s) => typeof redirectTo === 'string' && redirectTo.startsWith(s)) || SITE_URLS[0];
  const res = await fetch(`${SUPABASE_URL}/auth/v1/signup?redirect_to=${encodeURIComponent(origin)}`, {
    method: 'POST',
    headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim().toLowerCase(), password, data: { city, country } }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = String(data.msg || data.error_description || data.message || '');
    if (/already registered|already exists/i.test(msg)) fail(409, 'email', 'That email already has a shelf. Try signing in instead.');
    if (/password/i.test(msg)) fail(400, 'password', msg);
    fail(400, 'signup', 'We couldn’t make your shelf just now. Please try again.');
  }

  const user = data.user ?? data;
  // With email confirmation on, a repeat sign-up returns a stand-in user with
  // no identities. Treat it the same, so nobody can probe which emails exist.
  if (user?.id && Array.isArray(user.identities) && user.identities.length) {
    let pending: string | null = null;
    const b = pendingBottle ? await getBottle(pendingBottle) : null;
    if (b && isHolder(b, c)) {
      pending = String(b.id);
      await sql`update bottles set held_until = ${new Date(Date.now() + PENDING_KEEP_MS)} where id = ${b.id}`;
    }
    await sql`insert into profiles (id, city, country, tz, pending_bottle, pending_guest)
      values (${user.id}, ${city}, ${country}, ${validTz(tz) || 'UTC'}, ${pending}, ${pending ? c.guest : null})
      on conflict (id) do nothing`;
  }

  if (data.access_token) {
    return { session: { access_token: data.access_token, refresh_token: data.refresh_token, expires_at: data.expires_at } };
  }
  return { confirm: true };
}

async function saveProfile(c: Ctx) {
  if (!c.user) fail(401, 'account', 'Please sign in first.');
  const { city, country } = placeFrom(c.body);
  const tz = validTz(c.body.tz) || 'UTC';
  await sql`insert into profiles (id, city, country, tz) values (${c.user!.id}, ${city}, ${country}, ${tz})
    on conflict (id) do update set city = excluded.city, country = excluded.country, tz = excluded.tz`;
  return { ok: true };
}

async function updateTz(c: Ctx) {
  const tz = validTz(c.body.tz);
  if (c.user && c.profile && tz && tz !== c.profile.tz) await sql`update profiles set tz = ${tz} where id = ${c.user.id}`;
  return { ok: true };
}

async function sea(c: Ctx) {
  await sweep();
  const rows = await sql`
    select b.id, b.style,
      exists (select 1 from openings o where o.bottle_id = b.id and (o.guest = ${c.guest} or o.user_id = ${uid(c)})) as seen
    from bottles b
    where b.status = 'sea'
      and (b.author_user is null or b.author_user != ${uid(c)})
      and (b.author_guest is null or b.author_guest != ${c.guest})
      and not exists (select 1 from reports r where r.target_type = 'bottle' and r.target_id = b.id and r.reporter = ${reporterKey(c)})
    order by seen asc, random()
    limit ${SEA_SIZE}`;
  return { bottles: rows.map((r) => ({ id: String(r.id), style: r.style })) };
}

async function fish(c: Ctx, id: string) {
  await sweep();
  const u = await usage(c);
  if (u.opened > 0) fail(429, 'limit', 'You’ve opened today’s bottle. The tide brings another after midnight.');
  if (!c.user && (await ipCount(c.ip, 'open', DAY)) >= GUEST_IP_LIMITS.open) {
    fail(429, 'rate', 'The sea needs a little rest from this shore. Please come back later.');
  }
  const b = await getBottle(id);
  if (!b || b.status !== 'sea') fail(409, 'gone', 'That bottle drifted out of reach.');
  if (isAuthor(b!, c)) fail(403, 'own', 'This one is yours. Let someone else find it.');

  const claimed = await sql.begin(async (tx) => {
    const r = await tx`update bottles set status = 'held', holder_user = ${c.user?.id ?? null}, holder_guest = ${c.guest},
      held_until = ${new Date(Date.now() + HOLD_MS)} where id = ${b!.id} and status = 'sea' returning *`;
    if (!r.length) return null;
    await tx`insert into openings (bottle_id, user_id, guest, city, country, local_day)
      values (${b!.id}, ${c.user?.id ?? null}, ${c.guest}, ${c.profile?.city ?? null}, ${c.profile?.country ?? null}, ${u.today})`;
    return r[0];
  });
  if (!claimed) fail(409, 'gone', 'Someone else reached that bottle first.');
  if (!c.user) await logEvent(c.ip, 'open');
  return { bottle: await presentForReader(claimed!, c) };
}

async function giveBack(c: Ctx, id: string) {
  const b = await getBottle(id);
  if (!b) fail(404, 'missing', 'No such bottle.');
  if (!(isHolder(b!, c) || isKeeper(b!, c))) fail(409, 'not-yours', 'That bottle isn’t in your hands.');
  await sql`update bottles set status = 'sea', holder_user = null, holder_guest = null, held_until = null,
    kept_by = null, kept_at = null where id = ${b!.id}`;
  return { ok: true };
}

async function keep(c: Ctx, id: string) {
  requireAccount(c);
  const b = await getBottle(id);
  if (!b) fail(404, 'missing', 'No such bottle.');
  if (isKeeper(b!, c)) return { bottle: await presentForReader(b!, c) };
  if (!isHolder(b!, c)) fail(409, 'not-yours', 'That bottle has drifted back out to sea.');
  await keepFor(b!, c.user!.id, c.profile!, c.guest);
  return { bottle: await presentForReader((await getBottle(id))!, c) };
}

async function reply(c: Ctx, id: string) {
  const b = await getBottle(id);
  if (!b) fail(404, 'missing', 'No such bottle.');
  if (!(isHolder(b!, c) || isKeeper(b!, c)) || !(await iOpened(b!.id, c))) {
    fail(409, 'not-yours', 'You can only reply to a bottle you’re holding or have kept.');
  }
  if (await myReply(b!.id, c)) fail(409, 'replied', 'You’ve already replied to this bottle.');
  if (!c.user && (await ipCount(c.ip, 'reply', DAY)) >= GUEST_IP_LIMITS.reply) {
    fail(429, 'rate', 'The sea needs a little rest from this shore. Please come back later.');
  }
  const check = checkText(c.body.body);
  if (!check.ok) fail(400, 'content', check.message);
  await sql`insert into replies (bottle_id, user_id, guest, city, country, body)
    values (${b!.id}, ${c.user?.id ?? null}, ${c.guest}, ${c.profile?.city ?? null}, ${c.profile?.country ?? null}, ${(check as { text: string }).text})`;
  if (!c.user) await logEvent(c.ip, 'reply');
  return { bottle: await presentForReader(b!, c) };
}

async function write(c: Ctx) {
  const u = await usage(c);
  if (u.wrote > 0) fail(429, 'limit', 'You’ve sent today’s bottle. You can write another after midnight.');
  if (!c.user && (await ipCount(c.ip, 'write', DAY)) >= GUEST_IP_LIMITS.write) {
    fail(429, 'rate', 'The sea needs a little rest from this shore. Please come back later.');
  }
  const check = checkText(c.body.body);
  if (!check.ok) fail(400, 'content', check.message);
  const style = crypto.getRandomValues(new Uint32Array(1))[0] % 1000;
  await sql`insert into bottles (author_user, author_guest, body, style, local_day)
    values (${c.profile ? c.user!.id : null}, ${c.guest}, ${(check as { text: string }).text}, ${style}, ${u.today})`;
  if (!c.user) await logEvent(c.ip, 'write');
  return { ok: true, style };
}

async function collected(c: Ctx) {
  requireAccount(c);
  const rows = await sql`select * from bottles where kept_by = ${c.user!.id} and status = 'kept' order by kept_at desc`;
  return { bottles: await Promise.all(rows.map((b) => presentForReader(b, c))) };
}

async function written(c: Ctx) {
  requireAccount(c);
  const rows = await sql`select b.*, p.city as keeper_city, p.country as keeper_country
    from bottles b left join profiles p on p.id = b.kept_by
    where b.author_user = ${c.user!.id} order by b.created_at desc`;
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
        ? `On a shelf in ${where(b.keeper_city, b.keeper_country)}`
        : b.status === 'hidden' ? 'Taken from the sea after reports' : 'At sea',
      openings: opens.filter((o) => o.bottle_id === b.id).map((o) => ({ where: where(o.city, o.country), at: ms(o.opened_at) })),
      replies: reps.filter((r) => r.bottle_id === b.id).map((r) => ({ id: String(r.id), where: where(r.city, r.country), body: r.body, at: ms(r.created_at) })),
    })),
  };
}

async function report(c: Ctx) {
  const { type, id, reason } = c.body as Record<string, unknown>;
  const note = typeof reason === 'string' ? reason.slice(0, 300) : null;
  if ((await ipCount(c.ip, 'report', DAY)) >= 30) fail(429, 'rate', 'Thank you. We’ve received your reports.');

  if (type === 'bottle') {
    const b = await getBottle(id);
    if (!b) fail(404, 'missing', 'No such bottle.');
    if (!(isHolder(b!, c) || isKeeper(b!, c) || (await iOpened(b!.id, c)))) fail(403, 'not-yours', 'You can only report a letter you’ve read.');
    await logEvent(c.ip, 'report');
    await sql.begin(async (tx) => {
      await tx`insert into reports (target_type, target_id, reporter, reason) values ('bottle', ${b!.id}, ${reporterKey(c)}, ${note})
        on conflict do nothing`;
      const [{ n }] = await tx`select count(*)::int as n from reports where target_type = 'bottle' and target_id = ${b!.id}`;
      if (n >= REPORTS_TO_HIDE) {
        await tx`update bottles set status = 'hidden', holder_user = null, holder_guest = null, held_until = null,
          kept_by = null, kept_at = null where id = ${b!.id}`;
      } else if (isHolder(b!, c) || isKeeper(b!, c)) {
        await tx`update bottles set status = 'sea', holder_user = null, holder_guest = null, held_until = null,
          kept_by = null, kept_at = null where id = ${b!.id}`;
      }
    });
    return { ok: true };
  }

  if (type === 'reply') {
    const [r] = await sql`select r.id, b.author_user from replies r join bottles b on b.id = r.bottle_id where r.id = ${Number(id) || 0}`;
    if (!r || !c.user || r.author_user !== c.user.id) fail(403, 'not-yours', 'You can only report replies to your own letters.');
    await logEvent(c.ip, 'report');
    await sql`insert into reports (target_type, target_id, reporter, reason) values ('reply', ${r.id}, ${reporterKey(c)}, ${note})
      on conflict do nothing`;
    await sql`update replies set hidden = true where id = ${r.id}`;
    return { ok: true };
  }

  fail(400, 'type', 'Unknown report.');
}

// ---------- router ----------

type Handler = (c: Ctx, id: string) => Promise<unknown>;
const ROUTES: [string, RegExp, Handler][] = [
  ['GET', /^\/me$/, me],
  ['POST', /^\/signup$/, signup],
  ['POST', /^\/profile$/, saveProfile],
  ['POST', /^\/timezone$/, updateTz],
  ['GET', /^\/sea$/, sea],
  ['POST', /^\/bottles$/, write],
  ['POST', /^\/bottles\/(\d+)\/fish$/, fish],
  ['POST', /^\/bottles\/(\d+)\/return$/, giveBack],
  ['POST', /^\/bottles\/(\d+)\/keep$/, keep],
  ['POST', /^\/bottles\/(\d+)\/reply$/, reply],
  ['GET', /^\/shelf\/collected$/, collected],
  ['GET', /^\/shelf\/written$/, written],
  ['POST', /^\/report$/, report],
];

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') || '';
  const allowed = SITE_URLS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    'Access-Control-Allow-Origin': allowed ? origin : SITE_URLS[0],
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-guest-id, x-timezone',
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
      sql`delete from rate_events where at < now() - interval '2 days'`.catch(() => {});
    }
    return json(200, result);
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.code, message: err.message });
    console.error(err);
    return json(500, { error: 'server', message: 'Something went wrong at sea. Please try again.' });
  }
});
