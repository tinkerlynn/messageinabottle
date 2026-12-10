# Message in a Bottle

A calm web app where strangers around the world send anonymous letters out to sea.

Fish a bottle from the waves, pull the cork and read the letter. Keep it, reply once, or return it to the sea for someone else to find.

## How it's built

- **Static site** in `public/`: HTML, CSS and ES modules, with no build step.
- **Vercel** hosts the site, plus one small function, `api/session.js`, which:
  - keeps each browser's session in a long-lived httpOnly cookie;
  - reads the visitor's city and country from Vercel's geolocation headers and signs them, so the database can trust them.
- **Supabase** provides Auth (anonymous users, Google), Postgres, and one Edge Function, `supabase/functions/api`, which holds every rule. The browser can't touch the tables directly.
- **Cloudflare Turnstile** stops bots from making anonymous users.

## How it works

- **No sign-up.** Each browser gets its own anonymous shelf the first time it visits. Nobody is asked for a password.
- **Google, optionally.** "Continue with Google" links Google to the same anonymous user, so nothing is lost and the shelf works on other devices. It's offered on the shelf, and once, gently, after the first Keep. If that Google account already has a shelf, the app signs in to it and moves this device's bottles over. Today's openings and bottles move too, so daily limits still hold.
- **Device-only shelves** carry the note "Your shelf lives on this device. Add Google to keep it safe."
- **Location.** City and country come from Vercel's headers, never from a form or GPS. Only the city and country are stored, never the IP address or coordinates. Before the first bottle is opened or written, people see "Others may see you're in [city, country]." and can choose "Hide my city" (country only). They can change this on their shelf. If no location can be found, they appear as "Somewhere out there".
- **Shelves.**
  - Collected: kept bottles, with a marker on those you replied to. "Let go" returns a bottle to the sea.
  - Written: every bottle you sent, with its status ("At sea" or "On a shelf in [place]"), every opening, and any replies.
- **Limits.** 1 open and 1 write per day, resetting at local midnight, enforced on the server. 200 words per letter or reply, and one reply per bottle.
- **One reader at a time.** Fishing a bottle claims it. Closing without choosing, or leaving the page, returns it to sea. Unclaimed holds expire after 30 minutes. Nobody can fish their own bottles.
- **Safety.** A basic word filter that also blocks links, emails, phone numbers and handles. A report button on letters and replies; a letter reported by 3 people leaves the sea.
- **Sound and motion.** Synthesised waves after the first interaction, a cork pop, and a mute toggle. Slow animations, reduced when the system asks for reduced motion.

## Set it up

You'll need free accounts on Supabase, Vercel, Google Cloud and Cloudflare. Nothing secret goes in this repo: keys live in those dashboards.

1. **Supabase project.** Create one and keep the database password somewhere safe.
   - Run the two files in `supabase/migrations/` (SQL editor, or `supabase db push`).
   - Deploy the function: `supabase functions deploy api --no-verify-jwt`.
2. **Supabase Auth settings** (or push `supabase/config.toml` with `supabase config push`):
   - Turn on anonymous sign-ins and manual linking.
   - Set the Site URL and redirect URLs to your Vercel domain.
   - Add Google as a provider (client ID and secret from a Google Cloud OAuth client whose redirect URI is `https://<project-ref>.supabase.co/auth/v1/callback`).
   - Under Bot and Abuse Protection, turn on CAPTCHA with Turnstile and paste the Turnstile **secret** key.
3. **Function secrets:**
   ```bash
   supabase secrets set GEO_SECRET=<long random string> SITE_URL=https://your-site.vercel.app
   ```
   Make the random string with `openssl rand -hex 32`. The same value goes in Vercel.
4. **Vercel project** from this repo (framework: Other). Set these environment variables:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `GEO_SECRET`
5. **`public/js/config.js`:** fill in the Supabase URL, the anon (publishable) key and the Turnstile **site** key. These three are public by design.

## Run it locally

```bash
cp .env.example .env   # then fill it in
npm run dev
```

Then open http://localhost:5173. Locally there are no Vercel headers, so set `DEV_CITY` and `DEV_COUNTRY` in `.env` to pretend to be somewhere. You'll still need a Supabase project, either hosted or local with the Supabase CLI.

## Known limits

- Clearing cookies, or using a private window, starts a fresh anonymous shelf, and a fresh daily allowance with it. Turnstile and Supabase's per-IP limit on new anonymous users (30 an hour by default) slow this down, but don't stop it.
- Session refreshes go through Vercel, so Supabase sees Vercel's addresses, not visitors'. Its per-IP token refresh limit is shared across visitors: raise it in Supabase if traffic grows.
- Supabase Auth keeps its own logs, which include IP addresses. The app's tables never store them.
- Anonymous users that never come back stay in Supabase Auth until removed. Plan an occasional clean-up of old anonymous users with no bottles.

## Project layout

```
public/               the site: index.html, styles, ES modules
api/session.js        Vercel Function: session cookie and signed location
supabase/migrations/  database schema and starter letters
supabase/functions/   the api Edge Function and the content filter
scripts/serve.mjs     local preview server
vercel.json           security headers and static output
```
