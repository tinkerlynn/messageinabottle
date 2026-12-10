// Public connection details. These are safe to publish: the anon
// (publishable) key only lets the browser call the `api` function and the
// sign-in endpoints, and the Turnstile site key is meant to be public.
// The database tables are locked to everyone else.
// Never put the service_role / secret key, or any other secret, here.

export const SUPABASE_URL = 'https://YOUR-PROJECT-REF.supabase.co';
export const SUPABASE_ANON_KEY = 'YOUR-ANON-OR-PUBLISHABLE-KEY';

// Cloudflare Turnstile site key. Leave empty to skip the check (local only).
export const TURNSTILE_SITE_KEY = '';
