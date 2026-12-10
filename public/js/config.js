// Public connection details for Supabase. These are safe to publish:
// the anon (publishable) key only lets the browser call the `api` function
// and the login endpoints. The database tables are locked to everyone else.
// Never put the service_role / secret key here.

export const SUPABASE_URL = 'https://YOUR-PROJECT-REF.supabase.co';
export const SUPABASE_ANON_KEY = 'YOUR-ANON-OR-PUBLISHABLE-KEY';
