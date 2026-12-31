# Track Challenge · Variety Village

A small mobile web app for the walking/running challenge (Jan 8 – Feb 8) at the Variety Village track.

- **Sign in by name** — people type their name; the same name is the same account, and the browser stays signed in for a year. (Google sign-in can be switched on later.) Only first name + last initial appear on the leaderboard ("Priya S.").
- **Log a walk** by **laps** (each lap lights a lane on the track) or by **distance** (km), for today, yesterday, or any day of the challenge.
- **Leaderboard ranked by km**, with your standing and how far you are from the next person.
- **Countdown** that switches on its own: *starts in* → *ends in* → *final results* (podium).
- **Daily push reminder** at the time each person picks (8 AM / 12 PM / 6 PM, or any hour in settings), with their current rank. Plus one "final results" notification the day after it ends.
- Installable to the home screen (PWA), a quick intro animation, and smooth screen transitions.

Stack: Node 20+, Express, Postgres, plain JS front end (no build step).

---

## Deploy on Railway

1. **Push this folder to a GitHub repo**, then in Railway: *New Project → Deploy from GitHub repo*.
2. **Add Postgres**: in the project, *New → Database → PostgreSQL*. In your app service's **Variables**, add
   `DATABASE_URL` = `${{Postgres.DATABASE_URL}}` (Railway's reference variable).
3. **Give the app a domain**: app service → *Settings → Networking → Generate Domain*. Note the URL, e.g. `https://track-challenge.up.railway.app`.
4. **Optional — Google sign-in** (skip this for now: without it, people sign in by typing their name):
   - Go to Google Cloud Console → *APIs & Services → Credentials → Create credentials → OAuth client ID*.
   - If asked, set up the consent screen first (External, app name "Track Challenge", your email). Publish it so anyone can sign in.
   - Application type: **Web application**.
   - **Authorized JavaScript origins**: your Railway URL (and `http://localhost:3000` for local testing).
   - Copy the **Client ID** into the `GOOGLE_CLIENT_ID` variable.
5. **Generate push keys** on your computer: `npm install` then `npm run vapid`. Copy the two lines into Railway variables.
6. Add the rest of the variables (below) and deploy. Tables are created automatically on first start.

### Variables

| Variable | Example | Notes |
|---|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` | Required |
| `GOOGLE_CLIENT_ID` | `1234-abc.apps.googleusercontent.com` | Optional — leave unset to use name sign-in |
| `SESSION_SECRET` | a long random string | Required. Signs the login cookie |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | from `npm run vapid` | Needed for reminders |
| `VAPID_SUBJECT` | `mailto:you@example.com` | Contact for push services |
| `CHALLENGE_START_AT` | `2027-01-08T00:00` | Toronto local time |
| `CHALLENGE_END_AT` | `2027-02-08T23:59` | Toronto local time |
| `LAP_METERS` | `200` | **Confirm the real lap length** of the track |
| `NODE_ENV` | `production` | |
| `ADMIN_USER` / `ADMIN_PASSWORD` | your choice | Turns on the admin page at `/admin`. Leave unset to keep it off |
| `HIDDEN_USERS` | `Neil Taylor` | Full names (comma-separated) kept off the leaderboard and totals. They still see themselves |

Optional: `VENUE_NAME` (default "Variety Village"), `FINAL_RESULTS_HOUR` (default 10, i.e. 10 AM the day after), `CHALLENGE_TZ` (default `America/Toronto`).

Sign-in: with no `GOOGLE_CLIENT_ID`, people sign in by typing their name (the same name, ignoring capitals and spaces, is the same account — so it's honour-system, fine for a friendly group). Add `GOOGLE_CLIENT_ID` later to switch to Google; set `NAME_LOGIN=1` as well if you want both.

Test-only switch, **leave off in production**: `ALLOW_EARLY_LOGGING=1` (log walks before the start date).

---

## Admin page

Go to `/admin` on your app's address. The browser asks for the `ADMIN_USER` / `ADMIN_PASSWORD` you set on Railway. There you can:

- see everyone, their total km, walks, last walk and whether reminders are set up, and search by name
- open anyone's walks and delete a wrong one
- rename someone (for name sign-in, they sign in with the new name from then on; a name someone else already uses is refused)
- delete a person and all their walks

After 10 wrong passwords from the same connection, admin sign-in locks for 15 minutes.

## Reminders: what people need to know

- **Android / desktop Chrome:** tap *Turn on reminders* and allow notifications.
- **iPhone:** web reminders only work once the app is on the Home Screen. In Safari: *Share → Add to Home Screen*, open it from the icon, then turn reminders on in **My walks**. The app shows this hint automatically on iPhone.
- Reminders only go out during the challenge, once a day, at each person's chosen hour (Toronto time). Use **My walks → Send me a test reminder** to check.

## Rules built in

- Walks can only be logged for days within the challenge, and not in the future.
- Each walk is 1–250 laps or 0.1–50 km. People can delete their own walks until the challenge ends; after that, results are final.
- Ties share a rank. Whoever reached the distance first is listed first.

## Run locally

```bash
npm install
createdb track_challenge
DATABASE_URL=postgres://localhost:5432/track_challenge ALLOW_EARLY_LOGGING=1 npm run dev
# open http://localhost:3000
```

## Files

```
src/server.js     routes: sign-in, leaderboard, walks, settings, push, admin
src/push.js       reminder messages + scheduler that checks every 5 minutes (sends during each person's chosen hour)
src/standings.js  ranking
src/auth.js       Google token check + signed session cookie
src/time.js       Toronto-time helpers
src/db.js         Postgres connection + table setup
public/app.js     all screens, router, transitions
public/styles.css look + animations (intro, screen transitions)
public/sw.js      offline shell + notifications
public/admin/     the admin page (/admin)
```
