// Basic content filtering for letters and replies.
// It keeps letters anonymous (no contact details) and turns away the
// harshest language. It is a first line, not a full moderation system:
// the report button covers what it misses.

export const MAX_WORDS = 200;
export const MAX_CHARS = 2000;

const BLOCKED_WORDS = [
  'fuck', 'fucker', 'fucking', 'motherfucker', 'shit', 'cunt', 'bitch',
  'asshole', 'whore', 'slut', 'nigger', 'nigga', 'faggot', 'fag', 'retard',
  'kike', 'spic', 'chink', 'tranny', 'wetback', 'gook', 'raghead',
];

const BLOCKED_PHRASES = [
  'kill yourself', 'kill urself', 'kys', 'go die', 'hope you die',
];

const LEET: Record<string, string> = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[013457@$!]/g, (c: string) => LEET[c] || c)
    .replace(/(.)\1{2,}/g, '$1$1');
}

const EMAIL = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
const URL = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|net|org|io|co|me|app|xyz|ly|gg|info|biz|tv)\b/i;
const PHONE = /(?:\+?\d[\s().-]*){8,}/;
const HANDLE = /(?:^|\s)@[a-z0-9_.]{2,}/i;
const CONTACT_WORDS = /\b(?:instagram|insta|snapchat|snap|telegram|whatsapp|discord|tiktok|wechat|kik)\b\s*[:@-]/i;

export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function checkText(raw: unknown): { ok: true; text: string } | { ok: false; message: string } {
  if (typeof raw !== 'string') return { ok: false, message: 'There is nothing written yet.' };
  const text = raw.replace(/\r\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();
  if (!text) return { ok: false, message: 'There is nothing written yet.' };
  if (text.length > MAX_CHARS || countWords(text) > MAX_WORDS) {
    return { ok: false, message: `Letters can hold up to ${MAX_WORDS} words.` };
  }
  if (EMAIL.test(text) || URL.test(text) || PHONE.test(text) || HANDLE.test(text) || CONTACT_WORDS.test(text)) {
    return {
      ok: false,
      message: 'To keep everyone anonymous, letters can’t carry links, emails, phone numbers or handles.',
    };
  }
  const norm = normalize(text);
  const words = norm.split(/[^a-z]+/).filter(Boolean);
  const squashed = ` ${words.join(' ')} `;
  const harsh =
    words.some((w) => BLOCKED_WORDS.includes(w) || BLOCKED_WORDS.includes(w.replace(/(s|es|ed|ing)$/, ''))) ||
    BLOCKED_PHRASES.some((p) => squashed.includes(` ${p} `));
  if (harsh) {
    return { ok: false, message: 'Some words here are too sharp for the sea to carry. Could you soften them?' };
  }
  return { ok: true, text };
}
