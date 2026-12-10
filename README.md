# Message in a Bottle

A calm web app where strangers around the world send anonymous letters out to sea.

Fish a bottle from the waves, pull the cork and read the letter. Keep it, reply once, or return it to the sea for someone else to find.

## Run it

You need Node.js 22.13 or newer (it uses the built-in `node:sqlite`).

```bash
npm install
npm start
```

Then open http://localhost:3000. `npm run dev` restarts the server when files change.

No API keys or secrets are needed. The database is a local SQLite file in `data/`, which git ignores.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | Port to listen on |
| `DATA_DIR` | `./data` | Folder for the SQLite database |
| `TRUST_PROXY` | unset | Set (e.g. `1`) behind a reverse proxy so rate limits see real IPs |

## How it works

- **Guests** can open 1 bottle, reply to it, and write 1 bottle each day. Their letters and replies are delivered, but they get no shelf. Wherever a guest appears to others, they're "A passing visitor".
- **Accounts** (email, password, city, country) can keep bottles. The Collected shelf lists kept bottles, marks the ones you replied to, and lets you "Let go" of them. The Written shelf shows each bottle you sent, where it is ("At sea" or "On a shelf in city, country"), every opening by city and country, and any replies.
- **Limits**: 1 open and 1 write per day, resetting at the user's local midnight. Account limits are enforced on the server. Guest limits are tracked in the browser, with per-browser and per-IP limits on the server as a backstop.
- **One reader at a time**: fishing a bottle claims it. Closing without choosing, or leaving the page, returns it to sea. Unclaimed holds expire after 30 minutes.
- **Privacy**: names and emails are never shown to other users. Letters can't contain links, emails, phone numbers or social handles.
- **Safety**: a basic word filter, plus a report button on letters and replies. A letter reported by 3 people leaves the sea.
- **Sound**: gentle waves begin after your first interaction, with a cork pop when a bottle opens. It's all synthesised with the Web Audio API, and there's a mute button.
- **Motion**: slow animations everywhere, reduced to simple fades when the system asks for reduced motion.

## Project layout

```
server/   Express API, SQLite schema, auth, content filter, starter letters
public/   index.html, styles, and ES modules (scene painting, audio, app logic)
```
