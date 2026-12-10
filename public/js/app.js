import { api, beacon, countWords, localDay, TZ } from './api.js';
import { signIn, signOut, setSession, requestPasswordReset, updatePassword, consumeEmailLink } from './auth.js';
import { paintScene, layoutSea, centredBottle, miniBottle, el } from './scene.js';
import { startAudio, setMuted, isMuted, corkPop } from './audio.js';

const $ = (sel, root = document) => root.querySelector(sel);
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const wait = (ms) => new Promise((r) => setTimeout(r, reduceMotion.matches ? Math.min(ms, 60) : ms));
const MAX_WORDS = 200;

const state = {
  user: null,
  server: { opened: false, wrote: false },
  day: localDay(),
  sea: [],
  reading: null,   // the bottle in the reader's hands
  decided: false,  // whether they chose keep or return
  busy: false,
  afterAuth: null, // what to do once signed in (e.g. keep the bottle)
  authContext: 'default',
};

// ---------- small helpers ----------

function toast(message) {
  const t = $('#toast');
  t.textContent = message;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 5200);
}

const formatDate = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const formatDateTime = (ms) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function excerpt(text, n = 70) {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > n ? `${flat.slice(0, n).trimEnd()}…` : flat;
}

function make(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c) node.append(c);
  return node;
}

// ---------- daily limits ----------
// Guests are tracked in the browser; the server keeps a backstop.
// Accounts are counted on the server.

function guestUsage() {
  try {
    const u = JSON.parse(localStorage.getItem('mib_day') || '{}');
    if (u.day === localDay()) return u;
  } catch {
    /* ignore */
  }
  return { day: localDay(), opened: false, wrote: false };
}

function markUsed(key) {
  state.server[key] = true;
  if (!state.user) {
    const u = guestUsage();
    u[key] = true;
    localStorage.setItem('mib_day', JSON.stringify(u));
  }
  renderToday();
}

function used(key) {
  if (state.user) return state.server[key];
  return Boolean(guestUsage()[key] || state.server[key]);
}

function renderToday() {
  const opened = used('opened');
  const wrote = used('wrote');
  let text = 'Today: one bottle to open, one to write.';
  if (opened && wrote) text = 'That’s today’s bottles. The tide turns at midnight.';
  else if (opened) text = 'You’ve opened today’s bottle. One left to write.';
  else if (wrote) text = 'Your bottle is at sea. One left to open.';
  $('#today').textContent = text;
}

// ---------- overlays ----------

const stack = [];
const closers = {};

function focusables(root) {
  return [...root.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
    .filter((n) => !n.disabled && !n.closest('[hidden]') && n.offsetParent !== null);
}

function openOverlay(id, focusTarget) {
  const ov = document.getElementById(id);
  if (stack.some((s) => s.ov === ov)) return;
  ov.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => ov.classList.add('open')));
  stack.push({ ov, opener: document.activeElement });
  document.body.classList.add('has-overlay');
  setTimeout(() => (focusTarget || focusables(ov)[0])?.focus({ preventScroll: true }), 80);
}

function closeOverlay(id) {
  const i = stack.findIndex((s) => s.ov.id === id);
  if (i < 0) return;
  const [entry] = stack.splice(i, 1);
  entry.ov.classList.remove('open');
  setTimeout(() => {
    if (!entry.ov.classList.contains('open')) entry.ov.hidden = true;
  }, reduceMotion.matches ? 0 : 450);
  if (!stack.length) document.body.classList.remove('has-overlay');
  if (entry.opener && document.contains(entry.opener)) entry.opener.focus?.({ preventScroll: true });
}

function requestClose(id) {
  (closers[id] || (() => closeOverlay(id)))();
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-close]');
  if (btn) requestClose(btn.closest('.overlay').id);
});

document.addEventListener('keydown', (e) => {
  const top = stack[stack.length - 1];
  if (!top) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    requestClose(top.ov.id);
  } else if (e.key === 'Tab') {
    const items = focusables(top.ov);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    } else if (!top.ov.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    }
  }
});

function confirmBox(message, yesLabel = 'Yes') {
  return new Promise((resolve) => {
    $('#confirm-text').textContent = message;
    const yes = $('#confirm-yes');
    yes.textContent = yesLabel;
    const done = (answer) => {
      yes.onclick = null;
      closers.confirm = null;
      closeOverlay('confirm');
      resolve(answer);
    };
    yes.onclick = () => done(true);
    closers.confirm = () => done(false);
    openOverlay('confirm', yes);
  });
}

// ---------- word counters ----------

function bindCounter(textarea, counter, button) {
  const update = () => {
    const n = countWords(textarea.value);
    counter.textContent = `${n} / ${MAX_WORDS} words`;
    counter.classList.toggle('over', n > MAX_WORDS);
    if (button) button.disabled = n === 0 || n > MAX_WORDS;
  };
  textarea.addEventListener('input', update);
  update();
  return update;
}

// ---------- the sea ----------

const svg = $('#scene');

async function loadSea() {
  try {
    const { bottles } = await api('/sea');
    state.sea = bottles;
  } catch {
    state.sea = [];
  }
  const shown = layoutSea(svg, state.sea, pickBottle);
  $('#hint').textContent = shown
    ? 'Fish a bottle from the sea, or send one of your own.'
    : 'The sea is quiet right now. Why not send the first bottle?';
}

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => layoutSea(svg, state.sea, pickBottle), 250);
});

async function pickBottle(bottle, node) {
  startAudio();
  if (state.busy || state.reading) return;
  if (used('opened')) {
    toast('You’ve opened today’s bottle. The tide brings another after midnight.');
    return;
  }
  state.busy = true;
  node.classList.add('lifting');
  try {
    const { bottle: b } = await api(`/bottles/${bottle.id}/fish`, { method: 'POST' });
    markUsed('opened');
    await wait(900);
    openReader(b);
  } catch (err) {
    toast(err.message);
    if (err.code === 'gone' || err.code === 'own') {
      node.classList.add('drifting-away');
      setTimeout(loadSea, 1600);
    } else {
      node.classList.remove('lifting');
    }
    if (err.code === 'limit') markUsed('opened');
  } finally {
    state.busy = false;
  }
}

// ---------- reading a bottle ----------

function openReader(b) {
  state.reading = b;
  state.decided = false;

  const big = $('#big-bottle');
  big.replaceChildren();
  centredBottle(b.style, el('g', { class: 'big-bottle-art' }, big), 90);
  big.querySelector('.cork')?.addEventListener('click', uncork);

  const stage = $('#bottle-stage');
  stage.hidden = false;
  stage.className = 'bottle-stage';
  $('#uncork-btn').disabled = false;

  const scroll = $('#scroll');
  scroll.hidden = true;
  scroll.className = 'scroll';
  $('#paper').style.maxHeight = '0px';
  $('#reader-actions').hidden = true;
  $('#reader-actions').classList.remove('shown');

  $('#letter-date').textContent = `Cast to sea on ${formatDate(b.createdAt)}`;
  $('#letter-body').textContent = b.body;
  $('#reply-input').value = '';
  $('#reply-error').textContent = '';
  $('#reply-form').hidden = true;
  updateReplyCounter();
  renderReaderReply();

  openOverlay('reader', $('#uncork-btn'));
}

function renderReaderReply() {
  const b = state.reading;
  const replied = Boolean(b?.reply);
  $('#my-reply').hidden = !replied;
  if (replied) $('#my-reply-body').textContent = b.reply.body;
  $('#reply-btn').hidden = replied || !$('#reply-form').hidden;
}

async function uncork() {
  const stage = $('#bottle-stage');
  if (stage.classList.contains('uncorking')) return;
  startAudio();
  stage.classList.add('uncorking');
  $('#uncork-btn').disabled = true;
  await wait(380);
  corkPop();
  await wait(800);
  stage.classList.add('emptying');
  const scroll = $('#scroll');
  scroll.hidden = false;
  await wait(40);
  scroll.classList.add('rising');
  await wait(900);
  stage.hidden = true;
  const paper = $('#paper');
  paper.style.maxHeight = `${paper.scrollHeight}px`;
  scroll.classList.add('unrolled');
  await wait(2000);
  if (!state.reading) return;
  paper.style.maxHeight = 'none';
  const actions = $('#reader-actions');
  actions.hidden = false;
  requestAnimationFrame(() => actions.classList.add('shown'));
  paper.focus({ preventScroll: true });
}

$('#uncork-btn').addEventListener('click', uncork);

function leaveReader() {
  state.reading = null;
  closeOverlay('reader');
  setTimeout(loadSea, 700);
}

async function keepBottle() {
  const b = state.reading;
  if (!b) return;
  if (!state.user) {
    openAuth('signup', { context: 'keep', then: keepBottle });
    return;
  }
  try {
    await api(`/bottles/${b.id}/keep`, { method: 'POST' });
    state.decided = true;
    leaveReader();
    toast('Kept. It’s waiting on your shelf.');
  } catch (err) {
    toast(err.message);
    if (err.code === 'not-yours') {
      state.decided = true;
      leaveReader();
    }
  }
}

function returnBottle() {
  const b = state.reading;
  if (!b) return;
  state.decided = true;
  api(`/bottles/${b.id}/return`, { method: 'POST' }).catch(() => {});
  leaveReader();
  toast('Returned to the sea, for someone else to find.');
}

closers.reader = returnBottle; // closing without choosing returns it
$('#keep-btn').addEventListener('click', keepBottle);
$('#return-btn').addEventListener('click', returnBottle);

$('#reply-btn').addEventListener('click', () => {
  $('#reply-form').hidden = false;
  $('#reply-btn').hidden = true;
  $('#reply-input').focus();
});

const updateReplyCounter = bindCounter($('#reply-input'), $('#reply-count'), $('#reply-send'));

$('#reply-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const b = state.reading;
  if (!b) return;
  const send = $('#reply-send');
  send.disabled = true;
  $('#reply-error').textContent = '';
  try {
    const { bottle } = await api(`/bottles/${b.id}/reply`, { method: 'POST', body: { body: $('#reply-input').value } });
    b.reply = bottle.reply;
    $('#reply-form').hidden = true;
    renderReaderReply();
    toast('Your reply is on its way across the water.');
  } catch (err) {
    $('#reply-error').textContent = err.message;
    send.disabled = false;
  }
});

$('#report-btn').addEventListener('click', async () => {
  const b = state.reading;
  if (!b) return;
  const ok = await confirmBox('Report this letter? It will leave your hands, and you won’t be shown it again.', 'Report');
  if (!ok) return;
  try {
    await api('/report', { method: 'POST', body: { type: 'bottle', id: b.id } });
    state.decided = true;
    leaveReader();
    toast('Thank you. The letter has been reported.');
  } catch (err) {
    toast(err.message);
  }
});

// If the page closes mid-read, the bottle goes back to sea.
window.addEventListener('pagehide', () => {
  if (state.reading && !state.decided) beacon(`/bottles/${state.reading.id}/return`);
});

// ---------- writing a bottle ----------

const updateLetterCounter = bindCounter($('#letter-input'), $('#letter-count'), $('#cast-btn'));

function openWriter() {
  startAudio();
  if (used('wrote')) {
    toast('You’ve sent today’s bottle. You can write another after midnight.');
    return;
  }
  const stage = $('#writer .writer-stage');
  stage.classList.remove('rolling', 'casting');
  $('#writer-error').textContent = '';
  updateLetterCounter();
  openOverlay('writer', $('#letter-input'));
}

$('#write-btn').addEventListener('click', openWriter);
$('#writer-signup').addEventListener('click', () => openAuth('signup', { context: 'write' }));

$('#writer-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('#letter-input').value;
  const cast = $('#cast-btn');
  cast.disabled = true;
  $('#writer-error').textContent = '';
  try {
    const { style } = await api('/bottles', { method: 'POST', body: { body: text } });
    markUsed('wrote');
    const stage = $('#writer .writer-stage');
    const castSvg = $('#cast-bottle');
    castSvg.replaceChildren();
    centredBottle(style, el('g', {}, castSvg), -24);
    stage.classList.add('rolling');
    await wait(900);
    stage.classList.add('casting');
    await wait(2300);
    $('#letter-input').value = '';
    updateLetterCounter();
    closeOverlay('writer');
    toast('Your bottle is drifting out to sea.');
  } catch (err) {
    $('#writer-error').textContent = err.message;
    if (err.code === 'limit') markUsed('wrote');
    cast.disabled = false;
  }
});

// ---------- accounts ----------

function fillCountries() {
  const names = new Set();
  try {
    const dn = new Intl.DisplayNames(['en'], { type: 'region' });
    const A = 65;
    for (let i = 0; i < 26; i++) {
      for (let j = 0; j < 26; j++) {
        const code = String.fromCharCode(A + i, A + j);
        let name;
        try {
          name = dn.of(code);
        } catch {
          continue;
        }
        if (!name || name === code || /unknown|pseudo|outlying|european union|eurozone|united nations|world/i.test(name)) continue;
        names.add(name);
      }
    }
  } catch {
    /* very old browser */
  }
  const sorted = [...names].sort((a, b) => a.localeCompare(b));
  let guess = null;
  try {
    const region = new Intl.Locale(navigator.language).maximize().region;
    guess = region && new Intl.DisplayNames(['en'], { type: 'region' }).of(region);
  } catch {
    /* no guess */
  }
  document.querySelectorAll('select[data-countries]').forEach((select) => {
    select.append(make('option', { value: '', text: 'Choose your country' }));
    for (const n of sorted) select.append(make('option', { value: n, text: n }));
    if (guess && names.has(guess)) select.value = guess;
  });
}

const CONTEXTS = {
  keep: 'To keep a bottle, you’ll need a little shelf of your own. We’ll hold this one for you while you sign up.',
  write: 'With a shelf, you can see where your bottles travel and read the replies they bring back.',
  forgot: 'Tell us your email and we’ll send you a link to choose a new password.',
  reset: 'Choose a new password for your shelf.',
  profile: 'One last thing: where are you writing from? Others only ever see your city and country.',
  default: 'Keep the letters you find, and follow the ones you send.',
};

const MODES = {
  signup: { form: '#signup-form', title: 'A shelf of your own' },
  login: { form: '#login-form', title: 'Welcome back' },
  forgot: { form: '#forgot-form', title: 'Forgotten your password?' },
  reset: { form: '#reset-form', title: 'A new password' },
  profile: { form: '#profile-form', title: 'Where are you writing from?' },
  sent: { form: '#sent-panel', title: 'Check your email' },
};

function showAuthMode(mode, context) {
  for (const [name, m] of Object.entries(MODES)) $(m.form).hidden = name !== mode;
  $('#auth-title').textContent = MODES[mode].title;
  if (context || mode in CONTEXTS) $('#auth-context').textContent = CONTEXTS[context || mode] || CONTEXTS.default;
  $('#auth-context').hidden = mode === 'sent';
  const form = $(MODES[mode].form);
  const err = form.querySelector('.form-error');
  if (err) err.textContent = '';
  setTimeout(() => form.querySelector('input, button')?.focus(), 60);
}

function openAuth(mode, { context = 'default', then = null } = {}) {
  state.afterAuth = then;
  state.authContext = context;
  openOverlay('auth');
  showAuthMode(mode, context);
}

closers.auth = () => {
  state.afterAuth = null;
  closeOverlay('auth');
};

document.querySelectorAll('[data-switch]').forEach((b) =>
  b.addEventListener('click', () => showAuthMode(b.dataset.switch, b.dataset.switch === 'signup' ? state.authContext : null)));

function showSent(message) {
  $('#sent-message').textContent = message;
  showAuthMode('sent');
}

async function afterSignIn(greeting) {
  await refreshMe();
  closeOverlay('auth');
  const then = state.afterAuth;
  state.afterAuth = null;
  if (then) await then();
  else if (greeting) toast(greeting);
}

/** Wraps a form submit with validation, a busy button and error display. */
function onSubmit(selector, handler) {
  $(selector).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const err = f.querySelector('.form-error');
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    err.textContent = '';
    try {
      await handler(f, Object.fromEntries(new FormData(f)), (msg) => {
        throw Object.assign(new Error(msg), { user: true });
      });
    } catch (e2) {
      err.textContent = e2.message;
    } finally {
      btn.disabled = false;
    }
  });
}

onSubmit('#signup-form', async (f, data, invalid) => {
  if (!f.email.checkValidity() || !data.email) invalid('Please enter a valid email.');
  if (data.password.length < 8) invalid('Passwords need at least 8 characters.');
  if (!data.city.trim()) invalid('Please enter your city.');
  if (!data.country) invalid('Please choose your country.');
  const keeping = state.authContext === 'keep' && state.reading ? state.reading.id : null;
  const res = await api('/signup', {
    method: 'POST',
    body: { ...data, tz: TZ, pendingBottle: keeping, redirectTo: `${location.origin}/` },
  });
  f.reset();
  if (res.session) {
    setSession(res.session);
    await afterSignIn('Welcome. Your shelf is ready.');
    return;
  }
  // Email confirmation is on: the bottle waits for them.
  state.afterAuth = null;
  showSent(keeping
    ? `We’ve sent a link to ${data.email}. Open it to finish making your shelf. We’ll keep this bottle safe for you for two days, and it will be waiting on your shelf.`
    : `We’ve sent a link to ${data.email}. Open it to finish making your shelf.`);
  if (keeping) {
    state.decided = true;
    state.reading = null;
    closeOverlay('reader');
  }
});

onSubmit('#login-form', async (f, data, invalid) => {
  if (!data.email || !data.password) invalid('Please enter your email and password.');
  await signIn(data.email, data.password);
  api('/timezone', { method: 'POST', body: { tz: TZ } }).catch(() => {});
  f.reset();
  await afterSignIn('Welcome back to the shore.');
});

onSubmit('#forgot-form', async (f, data, invalid) => {
  if (!f.email.checkValidity() || !data.email) invalid('Please enter a valid email.');
  await requestPasswordReset(data.email);
  f.reset();
  showSent('If that email has a shelf, a link to choose a new password is on its way.');
});

onSubmit('#reset-form', async (f, data, invalid) => {
  if (data.password.length < 8) invalid('Passwords need at least 8 characters.');
  await updatePassword(data.password);
  f.reset();
  await afterSignIn('Your new password is saved.');
});

onSubmit('#profile-form', async (f, data, invalid) => {
  if (!data.city.trim()) invalid('Please enter your city.');
  if (!data.country) invalid('Please choose your country.');
  await api('/profile', { method: 'POST', body: { ...data, tz: TZ } });
  await afterSignIn('Your shelf is ready.');
});

function renderAuthUI() {
  const signedIn = Boolean(state.user);
  $('#shelf-btn').hidden = !signedIn;
  $('#signin-btn').hidden = signedIn;
  document.querySelectorAll('[data-guest-only]').forEach((n) => (n.hidden = signedIn));
}

$('#signin-btn').addEventListener('click', () => openAuth('login'));

async function refreshMe() {
  try {
    const me = await api('/me');
    state.user = me.user && me.user.city ? me.user : null;
    state.server = { opened: me.usage.opened, wrote: me.usage.wrote };
    if (me.needsProfile && !stack.some((s) => s.ov.id === 'auth')) openAuth('profile', { context: 'profile' });
    if (me.justKept) toast('The bottle you found is waiting on your shelf.');
  } catch {
    /* offline: keep what we have */
  }
  renderAuthUI();
  renderToday();
}

// ---------- shelves ----------

function selectTab(name) {
  for (const t of ['collected', 'written']) {
    const tab = $(`#tab-${t}`);
    const on = t === name;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    $(`#panel-${t}`).hidden = !on;
  }
}

$('#tab-collected').addEventListener('click', () => selectTab('collected'));
$('#tab-written').addEventListener('click', () => selectTab('written'));
$('.tabs').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const next = $('#tab-collected').getAttribute('aria-selected') === 'true' ? 'written' : 'collected';
  selectTab(next);
  $(`#tab-${next}`).focus();
});

async function openShelf() {
  if (!state.user) return openAuth('login');
  $('#shelf-where').textContent = `${state.user.city}, ${state.user.country}`;
  selectTab('collected');
  $('#panel-collected').replaceChildren(make('p', { class: 'empty', text: 'Dusting the shelf…' }));
  $('#panel-written').replaceChildren();
  openOverlay('shelf');
  await Promise.all([loadCollected(), loadWritten()]);
}

$('#shelf-btn').addEventListener('click', openShelf);

function replyForm(bottleId, onSent) {
  const textarea = make('textarea', { rows: 4, placeholder: 'Dear stranger…', 'aria-label': 'Your reply' });
  const counter = make('span', { class: 'word-count' });
  const send = make('button', { class: 'primary-btn small', type: 'submit', text: 'Send reply' });
  const error = make('p', { class: 'form-error', role: 'alert' });
  const form = make('form', { class: 'reply-form' },
    textarea,
    make('div', { class: 'form-foot' }, counter, send),
    error);
  bindCounter(textarea, counter, send);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    send.disabled = true;
    error.textContent = '';
    try {
      const { bottle } = await api(`/bottles/${bottleId}/reply`, { method: 'POST', body: { body: textarea.value } });
      onSent(bottle.reply);
      toast('Your reply is on its way across the water.');
    } catch (err) {
      error.textContent = err.message;
      send.disabled = false;
    }
  });
  return form;
}

function letterBlock(body) {
  return make('div', { class: 'card-letter' }, make('p', { class: 'letter-body', text: body }));
}

async function loadCollected() {
  const panel = $('#panel-collected');
  try {
    const { bottles } = await api('/shelf/collected');
    panel.replaceChildren();
    if (!bottles.length) {
      panel.append(make('p', { class: 'empty', text: 'Nothing here yet. Bottles you keep will rest on this shelf.' }));
      return;
    }
    for (const b of bottles) panel.append(collectedCard(b));
  } catch (err) {
    panel.replaceChildren(make('p', { class: 'empty', text: err.message }));
  }
}

function collectedCard(b) {
  const seal = make('span', { class: 'seal', title: 'You replied', text: 'Replied' });
  seal.hidden = !b.reply;
  const card = make('details', { class: 'shelf-card' });
  const summary = make('summary', {},
    miniBottle(b.style),
    make('span', { class: 'card-text' },
      make('span', { class: 'card-excerpt', text: excerpt(b.body) }),
      make('span', { class: 'card-meta', text: `Kept ${formatDate(b.keptAt || b.createdAt)}` })),
    seal);
  const replyArea = make('div', { class: 'card-reply' });
  const renderReply = (reply) => {
    replyArea.replaceChildren();
    if (reply) {
      seal.hidden = false;
      replyArea.append(make('p', { class: 'my-reply-label', text: `Your reply · ${formatDate(reply.at)}` }),
        make('p', { class: 'my-reply-body', text: reply.body }));
    } else {
      const open = make('button', { class: 'ghost-btn small', type: 'button', text: 'Reply' });
      open.addEventListener('click', () => {
        const form = replyForm(b.id, (r) => renderReply(r));
        open.replaceWith(form);
        form.querySelector('textarea').focus();
      });
      replyArea.append(open);
    }
  };
  renderReply(b.reply);

  const letGo = make('button', { class: 'ghost-btn small', type: 'button', text: 'Let go' });
  letGo.addEventListener('click', async () => {
    if (!(await confirmBox('Let this bottle drift back out to sea? Someone else may find it.', 'Let go'))) return;
    try {
      await api(`/bottles/${b.id}/return`, { method: 'POST' });
      card.classList.add('leaving');
      setTimeout(() => {
        card.remove();
        if (!$('#panel-collected .shelf-card')) loadCollected();
      }, 600);
      toast('It drifts back out to sea.');
      setTimeout(loadSea, 800);
    } catch (err) {
      toast(err.message);
    }
  });
  const report = make('button', { class: 'text-btn', type: 'button', text: 'Report' });
  report.addEventListener('click', async () => {
    if (!(await confirmBox('Report this letter? It will leave your shelf.', 'Report'))) return;
    try {
      await api('/report', { method: 'POST', body: { type: 'bottle', id: b.id } });
      card.remove();
      toast('Thank you. The letter has been reported.');
    } catch (err) {
      toast(err.message);
    }
  });

  card.append(summary, make('div', { class: 'card-body' },
    letterBlock(b.body),
    replyArea,
    make('div', { class: 'card-actions' }, letGo, report)));
  return card;
}

async function loadWritten() {
  const panel = $('#panel-written');
  try {
    const { bottles } = await api('/shelf/written');
    panel.replaceChildren();
    if (!bottles.length) {
      panel.append(make('p', { class: 'empty', text: 'Bottles you send while signed in will be listed here, with everywhere they travel.' }));
      return;
    }
    for (const b of bottles) panel.append(writtenCard(b));
  } catch (err) {
    panel.replaceChildren(make('p', { class: 'empty', text: err.message }));
  }
}

function writtenCard(b) {
  const atSea = b.status === 'At sea';
  const summary = make('summary', {},
    miniBottle(b.style),
    make('span', { class: 'card-text' },
      make('span', { class: 'card-excerpt', text: excerpt(b.body) }),
      make('span', { class: 'card-meta', text: `Written ${formatDateTime(b.createdAt)}` })),
    make('span', { class: `status ${atSea ? 'at-sea' : 'ashore'}`, text: b.status }));

  const openings = b.openings.length
    ? make('ul', { class: 'journey' }, ...b.openings.map((o) => make('li', {},
      make('span', { class: 'place', text: o.where }), make('span', { class: 'when', text: formatDate(o.at) }))))
    : make('p', { class: 'quiet', text: 'Not opened yet. Still drifting.' });

  const replies = b.replies.length
    ? make('div', { class: 'replies' }, ...b.replies.map((r) => {
      const report = make('button', { class: 'text-btn', type: 'button', text: 'Report' });
      const item = make('article', { class: 'reply' },
        make('p', { class: 'reply-meta', text: `${r.where} · ${formatDate(r.at)}` }),
        make('p', { class: 'reply-body', text: r.body }),
        report);
      report.addEventListener('click', async () => {
        if (!(await confirmBox('Report this reply? It will be hidden from your shelf.', 'Report'))) return;
        try {
          await api('/report', { method: 'POST', body: { type: 'reply', id: r.id } });
          item.remove();
          toast('Thank you. The reply has been reported.');
        } catch (err) {
          toast(err.message);
        }
      });
      return item;
    }))
    : make('p', { class: 'quiet', text: 'No replies yet.' });

  return make('details', { class: 'shelf-card' }, summary,
    make('div', { class: 'card-body' },
      letterBlock(b.body),
      make('h3', { class: 'card-heading', text: 'Opened by' }), openings,
      make('h3', { class: 'card-heading', text: 'Replies' }), replies));
}

$('#signout-btn').addEventListener('click', async () => {
  await signOut();
  state.user = null;
  closeOverlay('shelf');
  await refreshMe();
  loadSea();
  toast('Signed out. The sea will be here when you return.');
});

// ---------- sound ----------

function renderMute() {
  const m = isMuted();
  const b = $('#mute-btn');
  b.setAttribute('aria-pressed', String(m));
  b.setAttribute('aria-label', m ? 'Unmute sound' : 'Mute sound');
  b.classList.toggle('muted', m);
}

$('#mute-btn').addEventListener('click', () => {
  startAudio();
  setMuted(!isMuted());
  renderMute();
});

// Waves begin with the first interaction (browsers require a gesture).
const firstTouch = () => {
  startAudio();
  window.removeEventListener('pointerdown', firstTouch);
  window.removeEventListener('keydown', firstTouch);
};
window.addEventListener('pointerdown', firstTouch);
window.addEventListener('keydown', firstTouch);

// ---------- start ----------

// Limits reset at local midnight.
setInterval(async () => {
  if (localDay() !== state.day) {
    state.day = localDay();
    await refreshMe();
    loadSea();
  }
}, 60 * 1000);

paintScene(svg);
fillCountries();
renderMute();
renderToday();
const link = consumeEmailLink();
await refreshMe();
if (link.error) toast('That link has expired or was already used. Please try again.');
else if (link.type === 'recovery') openAuth('reset', { context: 'reset' });
else if (link.type === 'signup' && state.user) toast('Your email is confirmed. Welcome to the shore.');
await loadSea();
document.body.classList.add('ready');
