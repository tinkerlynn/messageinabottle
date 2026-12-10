import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { q, transaction } from './db.js';
import { checkText, MAX_WORDS } from './filter.js';
import { hashPassword, verifyPassword, newToken, sha256 } from './auth.js';
import { seedIfEmpty } from './seed.js';

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(import.meta.dirname, '..', 'public');
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const HOLD_MS = 30 * MINUTE; // how long a fished bottle stays in someone's hands
const SESSION_MS = 30 * DAY;
const SEA_SIZE = 7;
const REPORTS_TO_HIDE = 3;
const PASSING_VISITOR = 'A passing visitor';

// Server-side backstop for guests, whose daily limits live in the browser.
const GUEST_IP_LIMITS = { open: 6, write: 6, reply: 6 };

seedIfEmpty();

const app = express();
if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data:",
      "connect-src 'self'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  });
  next();
});

app.use(express.json({ limit: '16kb' }));

// ---------- helpers ----------

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    try {
      out[key] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      /* ignore malformed cookie */
    }
  }
  return out;
}

function cookieOptions(req, maxAge) {
  return { httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/', maxAge };
}

function validTz(tz) {
  if (typeof tz !== 'string' || tz.length > 64) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

function localDay(tz, t = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
}

function where(city, country) {
  return city && country ? `${city}, ${country}` : PASSING_VISITOR;
}

function fail(res, status, error, message) {
  return res.status(status).json({ error, message });
}

function ipCount(ip, kind, windowMs) {
  return q('SELECT COUNT(*) AS n FROM rate_events WHERE ip = ? AND kind = ? AND at > ?').get(ip, kind, Date.now() - windowMs).n;
}

function logEvent(ip, kind) {
  q('INSERT INTO rate_events (ip, kind, at) VALUES (?, ?, ?)').run(ip, kind, Date.now());
}

function sweep() {
  q(`UPDATE bottles SET status = 'sea', holder_user_id = NULL, holder_guest = NULL, held_until = NULL
     WHERE status = 'held' AND held_until < ?`).run(Date.now());
}

function usage(req) {
  const today = localDay(req.tz);
  const uid = req.user?.id ?? -1;
  // An account also counts anything done from the same browser as a guest
  // earlier today, so signing up doesn't grant a second bottle.
  const opened = q('SELECT COUNT(*) AS n FROM openings WHERE (user_id = ? OR guest = ?) AND local_day = ?').get(uid, req.guest, today).n;
  const wrote = q('SELECT COUNT(*) AS n FROM bottles WHERE (author_user_id = ? OR author_guest = ?) AND local_day = ?').get(uid, req.guest, today).n;
  return { today, opened, wrote };
}

function isAuthor(b, req) {
  return (req.user && b.author_user_id === req.user.id) || b.author_guest === req.guest;
}

function isHolder(b, req) {
  return b.status === 'held' && ((req.user && b.holder_user_id === req.user.id) || b.holder_guest === req.guest);
}

function isKeeper(b, req) {
  return b.status === 'kept' && req.user && b.kept_by === req.user.id;
}

function reporterKey(req) {
  return req.user ? `u:${req.user.id}` : `g:${req.guest}`;
}

function myReply(bottleId, req) {
  return q(`SELECT body, created_at FROM replies
            WHERE bottle_id = ? AND (guest = ? OR user_id = ?) ORDER BY id LIMIT 1`).get(bottleId, req.guest, req.user?.id ?? -1);
}

function iOpened(bottleId, req) {
  return Boolean(q('SELECT 1 FROM openings WHERE bottle_id = ? AND (guest = ? OR user_id = ?)').get(bottleId, req.guest, req.user?.id ?? -1));
}

function presentForReader(b, req) {
  const reply = myReply(b.id, req);
  return {
    id: b.id,
    body: b.body,
    style: b.style,
    createdAt: b.created_at,
    keptAt: b.kept_at ?? null,
    reply: reply ? { body: reply.body, at: reply.created_at } : null,
  };
}

function getBottle(id) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return null;
  return q('SELECT * FROM bottles WHERE id = ?').get(n);
}

function startSession(req, res, userId) {
  const token = newToken();
  q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha256(token), userId, Date.now() + SESSION_MS);
  res.cookie('mib_session', token, cookieOptions(req, SESSION_MS));
  // Anything this browser was holding as a guest now belongs to the account,
  // so the reader goes straight back to the same bottle after signing up.
  q("UPDATE bottles SET holder_user_id = ? WHERE status = 'held' AND holder_guest = ?").run(userId, req.guest);
}

function publicUser(u) {
  return u ? { email: u.email, city: u.city, country: u.country } : null;
}

// ---------- identity ----------

app.use('/api', (req, res, next) => {
  // Same-origin check for anything that changes state.
  if (req.method !== 'GET') {
    const origin = req.get('origin');
    if (origin) {
      try {
        if (new URL(origin).host !== req.get('host')) return fail(res, 403, 'origin', 'Cross-site request refused.');
      } catch {
        return fail(res, 403, 'origin', 'Cross-site request refused.');
      }
    }
  }

  const cookies = parseCookies(req.headers.cookie);
  let guest = cookies.mib_guest;
  if (!guest || !/^[a-f0-9]{32}$/.test(guest)) {
    guest = crypto.randomBytes(16).toString('hex');
    res.cookie('mib_guest', guest, cookieOptions(req, 400 * DAY));
  }
  req.guest = guest;
  req.user = null;
  if (cookies.mib_session) {
    req.user =
      q(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha256(cookies.mib_session), Date.now()) || null;
  }
  req.tz = req.user ? req.user.tz : validTz(req.get('x-timezone')) || 'UTC';
  next();
});

function requireAccount(req, res, next) {
  if (!req.user) return fail(res, 401, 'account', 'You’ll need a shelf of your own for that.');
  next();
}

// ---------- account ----------

app.get('/api/me', (req, res) => {
  const u = usage(req);
  res.json({
    user: publicUser(req.user),
    usage: { opened: u.opened > 0, wrote: u.wrote > 0, day: u.today },
    maxWords: MAX_WORDS,
  });
});

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const PLACE_RE = /^[\p{L}\p{M}][\p{L}\p{M} .'’()&-]{0,59}$/u;

app.post('/api/signup', (req, res) => {
  const { email, password, city, country, tz } = req.body || {};
  if (ipCount(req.ip, 'signup', DAY) >= 5) return fail(res, 429, 'rate', 'Too many new shelves from here today. Please try tomorrow.');
  if (typeof email !== 'string' || !EMAIL_RE.test(email.trim())) return fail(res, 400, 'email', 'Please enter a valid email.');
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) {
    return fail(res, 400, 'password', 'Passwords need at least 8 characters.');
  }
  const c = typeof city === 'string' ? city.trim().replace(/\s+/g, ' ') : '';
  const k = typeof country === 'string' ? country.trim().replace(/\s+/g, ' ') : '';
  if (!PLACE_RE.test(c)) return fail(res, 400, 'city', 'Please enter your city.');
  if (!PLACE_RE.test(k)) return fail(res, 400, 'country', 'Please choose your country.');
  logEvent(req.ip, 'signup');
  const normalizedEmail = email.trim().toLowerCase();
  if (q('SELECT 1 FROM users WHERE email = ?').get(normalizedEmail)) {
    return fail(res, 409, 'email', 'That email already has a shelf. Try signing in instead.');
  }
  const { lastInsertRowid } = q(
    'INSERT INTO users (email, pw_hash, city, country, tz, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(normalizedEmail, hashPassword(password), c, k, validTz(tz) || 'UTC', Date.now());
  const user = q('SELECT * FROM users WHERE id = ?').get(lastInsertRowid);
  startSession(req, res, user.id);
  res.status(201).json({ user: publicUser(user) });
});

app.post('/api/login', (req, res) => {
  const { email, password, tz } = req.body || {};
  if (ipCount(req.ip, 'login', 15 * MINUTE) >= 10) return fail(res, 429, 'rate', 'Too many tries. Please wait a few minutes.');
  logEvent(req.ip, 'login');
  if (typeof email !== 'string' || typeof password !== 'string') return fail(res, 400, 'login', 'Please enter your email and password.');
  const user = q('SELECT * FROM users WHERE email = ?').get(email.trim().toLowerCase());
  if (!verifyPassword(password, user?.pw_hash) || !user) return fail(res, 401, 'login', 'That email and password don’t match.');
  const zone = validTz(tz);
  if (zone && zone !== user.tz) q('UPDATE users SET tz = ? WHERE id = ?').run(zone, user.id);
  startSession(req, res, user.id);
  res.json({ user: publicUser(user) });
});

app.post('/api/logout', (req, res) => {
  const token = parseCookies(req.headers.cookie).mib_session;
  if (token) q('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.clearCookie('mib_session', { path: '/' });
  res.json({ ok: true });
});

// ---------- the sea ----------

app.get('/api/sea', (req, res) => {
  sweep();
  const rows = q(`
    SELECT b.id, b.style,
           EXISTS (SELECT 1 FROM openings o WHERE o.bottle_id = b.id AND (o.guest = ? OR o.user_id = ?)) AS seen
    FROM bottles b
    WHERE b.status = 'sea'
      AND (b.author_user_id IS NULL OR b.author_user_id != ?)
      AND (b.author_guest IS NULL OR b.author_guest != ?)
      AND NOT EXISTS (SELECT 1 FROM reports r WHERE r.target_type = 'bottle' AND r.target_id = b.id AND r.reporter = ?)
    ORDER BY seen ASC, random()
    LIMIT ?`).all(req.guest, req.user?.id ?? -1, req.user?.id ?? -1, req.guest, reporterKey(req), SEA_SIZE);
  res.json({ bottles: rows.map((r) => ({ id: r.id, style: r.style })) });
});

app.post('/api/bottles/:id/fish', (req, res) => {
  sweep();
  const u = usage(req);
  if (u.opened > 0) {
    return fail(res, 429, 'limit', 'You’ve opened today’s bottle. The tide brings another after midnight.');
  }
  if (!req.user && ipCount(req.ip, 'open', DAY) >= GUEST_IP_LIMITS.open) {
    return fail(res, 429, 'rate', 'The sea needs a little rest from this shore. Please come back later.');
  }
  const b = getBottle(req.params.id);
  if (!b || b.status !== 'sea') return fail(res, 409, 'gone', 'That bottle drifted out of reach.');
  if (isAuthor(b, req)) return fail(res, 403, 'own', 'This one is yours. Let someone else find it.');

  const claimed = transaction(() => {
    const r = q(`UPDATE bottles SET status = 'held', holder_user_id = ?, holder_guest = ?, held_until = ?
                 WHERE id = ? AND status = 'sea'`).run(req.user?.id ?? null, req.guest, Date.now() + HOLD_MS, b.id);
    if (r.changes === 0) return false;
    q(`INSERT INTO openings (bottle_id, user_id, guest, city, country, opened_at, local_day)
       VALUES (?, ?, ?, ?, ?, ?, ?)`).run(b.id, req.user?.id ?? null, req.guest, req.user?.city ?? null, req.user?.country ?? null, Date.now(), u.today);
    return true;
  });
  if (!claimed) return fail(res, 409, 'gone', 'Someone else reached that bottle first.');
  if (!req.user) logEvent(req.ip, 'open');
  res.json({ bottle: presentForReader(getBottle(b.id), req) });
});

app.post('/api/bottles/:id/return', (req, res) => {
  const b = getBottle(req.params.id);
  if (!b) return fail(res, 404, 'missing', 'No such bottle.');
  if (isHolder(b, req) || isKeeper(b, req)) {
    q(`UPDATE bottles SET status = 'sea', holder_user_id = NULL, holder_guest = NULL, held_until = NULL,
         kept_by = NULL, kept_at = NULL WHERE id = ?`).run(b.id);
    return res.json({ ok: true });
  }
  fail(res, 409, 'not-yours', 'That bottle isn’t in your hands.');
});

app.post('/api/bottles/:id/keep', requireAccount, (req, res) => {
  const b = getBottle(req.params.id);
  if (!b) return fail(res, 404, 'missing', 'No such bottle.');
  if (isKeeper(b, req)) return res.json({ bottle: presentForReader(b, req) });
  if (!isHolder(b, req)) return fail(res, 409, 'not-yours', 'That bottle has drifted back out to sea.');
  transaction(() => {
    q(`UPDATE bottles SET status = 'kept', kept_by = ?, kept_at = ?, holder_user_id = NULL,
         holder_guest = NULL, held_until = NULL WHERE id = ?`).run(req.user.id, Date.now(), b.id);
    // A guest who signed up to keep this bottle: the opening is now theirs.
    q(`UPDATE openings SET user_id = ?, city = ?, country = ?
       WHERE bottle_id = ? AND guest = ? AND user_id IS NULL`).run(req.user.id, req.user.city, req.user.country, b.id, req.guest);
    q(`UPDATE replies SET user_id = ?, city = ?, country = ?
       WHERE bottle_id = ? AND guest = ? AND user_id IS NULL`).run(req.user.id, req.user.city, req.user.country, b.id, req.guest);
  });
  res.json({ bottle: presentForReader(getBottle(b.id), req) });
});

app.post('/api/bottles/:id/reply', (req, res) => {
  const b = getBottle(req.params.id);
  if (!b) return fail(res, 404, 'missing', 'No such bottle.');
  if (!(isHolder(b, req) || isKeeper(b, req)) || !iOpened(b.id, req)) {
    return fail(res, 409, 'not-yours', 'You can only reply to a bottle you’re holding or have kept.');
  }
  if (myReply(b.id, req)) return fail(res, 409, 'replied', 'You’ve already replied to this bottle.');
  if (!req.user && ipCount(req.ip, 'reply', DAY) >= GUEST_IP_LIMITS.reply) {
    return fail(res, 429, 'rate', 'The sea needs a little rest from this shore. Please come back later.');
  }
  const check = checkText(req.body?.body);
  if (!check.ok) return fail(res, 400, 'content', check.message);
  q(`INSERT INTO replies (bottle_id, user_id, guest, city, country, body, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`).run(b.id, req.user?.id ?? null, req.guest, req.user?.city ?? null, req.user?.country ?? null, check.text, Date.now());
  if (!req.user) logEvent(req.ip, 'reply');
  res.status(201).json({ bottle: presentForReader(b, req) });
});

app.post('/api/bottles', (req, res) => {
  const u = usage(req);
  if (u.wrote > 0) {
    return fail(res, 429, 'limit', 'You’ve sent today’s bottle. You can write another after midnight.');
  }
  if (!req.user && ipCount(req.ip, 'write', DAY) >= GUEST_IP_LIMITS.write) {
    return fail(res, 429, 'rate', 'The sea needs a little rest from this shore. Please come back later.');
  }
  const check = checkText(req.body?.body);
  if (!check.ok) return fail(res, 400, 'content', check.message);
  const style = crypto.randomInt(0, 1000);
  q(`INSERT INTO bottles (author_user_id, author_guest, body, style, created_at, local_day, status)
     VALUES (?, ?, ?, ?, ?, ?, 'sea')`).run(req.user?.id ?? null, req.guest, check.text, style, Date.now(), u.today);
  if (!req.user) logEvent(req.ip, 'write');
  res.status(201).json({ ok: true, style });
});

// ---------- shelves ----------

app.get('/api/shelf/collected', requireAccount, (req, res) => {
  const rows = q("SELECT * FROM bottles WHERE kept_by = ? AND status = 'kept' ORDER BY kept_at DESC").all(req.user.id);
  res.json({ bottles: rows.map((b) => presentForReader(b, req)) });
});

app.get('/api/shelf/written', requireAccount, (req, res) => {
  const rows = q('SELECT * FROM bottles WHERE author_user_id = ? ORDER BY created_at DESC').all(req.user.id);
  const openings = q('SELECT city, country, opened_at FROM openings WHERE bottle_id = ? ORDER BY opened_at');
  const replies = q('SELECT id, city, country, body, created_at FROM replies WHERE bottle_id = ? AND hidden = 0 ORDER BY created_at');
  const keeper = q('SELECT city, country FROM users WHERE id = ?');
  res.json({
    bottles: rows.map((b) => {
      let status = 'At sea';
      if (b.status === 'kept') {
        const k = keeper.get(b.kept_by);
        status = `On a shelf in ${where(k?.city, k?.country)}`;
      } else if (b.status === 'hidden') {
        status = 'Taken from the sea after reports';
      }
      return {
        id: b.id,
        body: b.body,
        style: b.style,
        createdAt: b.created_at,
        status,
        openings: openings.all(b.id).map((o) => ({ where: where(o.city, o.country), at: o.opened_at })),
        replies: replies.all(b.id).map((r) => ({ id: r.id, where: where(r.city, r.country), body: r.body, at: r.created_at })),
      };
    }),
  });
});

// ---------- reports ----------

app.post('/api/report', (req, res) => {
  const { type, id, reason } = req.body || {};
  const reporter = reporterKey(req);
  const note = typeof reason === 'string' ? reason.slice(0, 300) : null;
  if (ipCount(req.ip, 'report', DAY) >= 30) return fail(res, 429, 'rate', 'Thank you. We’ve received your reports.');

  if (type === 'bottle') {
    const b = getBottle(id);
    if (!b) return fail(res, 404, 'missing', 'No such bottle.');
    if (!(isHolder(b, req) || isKeeper(b, req) || iOpened(b.id, req))) return fail(res, 403, 'not-yours', 'You can only report a letter you’ve read.');
    logEvent(req.ip, 'report');
    transaction(() => {
      q('INSERT OR IGNORE INTO reports (target_type, target_id, reporter, reason, created_at) VALUES (?, ?, ?, ?, ?)').run('bottle', b.id, reporter, note, Date.now());
      const { n } = q("SELECT COUNT(*) AS n FROM reports WHERE target_type = 'bottle' AND target_id = ?").get(b.id);
      if (n >= REPORTS_TO_HIDE) {
        q(`UPDATE bottles SET status = 'hidden', holder_user_id = NULL, holder_guest = NULL, held_until = NULL,
             kept_by = NULL, kept_at = NULL WHERE id = ?`).run(b.id);
      } else if (isHolder(b, req) || isKeeper(b, req)) {
        // Out of the reporter's hands; they won't be shown it again.
        q(`UPDATE bottles SET status = 'sea', holder_user_id = NULL, holder_guest = NULL, held_until = NULL,
             kept_by = NULL, kept_at = NULL WHERE id = ?`).run(b.id);
      }
    });
    return res.json({ ok: true });
  }

  if (type === 'reply') {
    const r = q('SELECT r.*, b.author_user_id FROM replies r JOIN bottles b ON b.id = r.bottle_id WHERE r.id = ?').get(Number(id));
    if (!r || !req.user || r.author_user_id !== req.user.id) return fail(res, 403, 'not-yours', 'You can only report replies to your own letters.');
    logEvent(req.ip, 'report');
    q('INSERT OR IGNORE INTO reports (target_type, target_id, reporter, reason, created_at) VALUES (?, ?, ?, ?, ?)').run('reply', r.id, reporter, note, Date.now());
    q('UPDATE replies SET hidden = 1 WHERE id = ?').run(r.id);
    return res.json({ ok: true });
  }

  fail(res, 400, 'type', 'Unknown report.');
});

// ---------- static ----------

app.use('/api', (req, res) => fail(res, 404, 'missing', 'Not found.'));
app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));

app.use((err, req, res, _next) => {
  if (err.type === 'entity.parse.failed') return fail(res, 400, 'json', 'Malformed request.');
  if (err.type === 'entity.too.large') return fail(res, 413, 'size', 'That letter is too heavy for a bottle.');
  console.error(err);
  fail(res, 500, 'server', 'Something went wrong at sea. Please try again.');
});

// Tidy old rate-limit records now and then.
setInterval(() => q('DELETE FROM rate_events WHERE at < ?').run(Date.now() - 2 * DAY), 60 * MINUTE).unref();

app.listen(PORT, () => {
  console.log(`Message in a Bottle is listening on http://localhost:${PORT}`);
});
