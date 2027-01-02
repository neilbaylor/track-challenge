const path = require('path');
const express = require('express');
const compression = require('compression');
const config = require('./config');
const { q, migrate } = require('./db');
const { todayLocal, addDays, challenge } = require('./time');
const auth = require('./auth');
const push = require('./push');
const { getStandings, positionOf } = require('./standings');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(compression());
app.use(express.json({ limit: '20kb' }));
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY' });
  next();
});

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
app.use('/api', wrap(auth.loadUser));

// Tiny in-memory rate limit for writes.
const hits = new Map();
function rateLimit(max, windowMs) {
  return (req, res, next) => {
    const key = `${req.path}:${req.user ? req.user.id : req.ip}`;
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) return res.status(429).json({ error: 'Slow down a little and try again.' });
    list.push(now); hits.set(key, list);
    next();
  };
}

const publicUser = (u) => u && ({
  id: u.id, name: u.display_name, fullName: u.full_name, picture: u.picture,
  remindersOn: u.reminders_on, reminderHour: u.reminder_hour, onboarded: u.onboarded,
});

// ---------- config & auth ----------
app.get('/api/config', (req, res) => {
  res.json({
    googleClientId: config.googleClientId,
    nameLogin: config.nameLogin,
    vapidPublicKey: push.enabled ? config.vapidPublicKey : null,
    startAt: challenge.startInstant.toISOString(),
    endAt: challenge.endInstant.toISOString(),
    startDate: challenge.startDate,
    endDate: challenge.endDate,
    lapMeters: config.lapMeters,
    venue: config.venueName,
    today: todayLocal(),
    phase: challenge.phase(),
    allowEarlyLogging: config.allowEarlyLogging,
    user: publicUser(req.user),
  });
});

app.post('/api/auth/google', rateLimit(20, 60e3), wrap(async (req, res) => {
  if (!config.googleClientId) return res.status(500).json({ error: 'Google sign-in is not configured yet.' });
  const profile = await auth.verifyGoogleCredential(String(req.body.credential || '')).catch(() => null);
  if (!profile) return res.status(401).json({ error: 'Google sign-in failed. Please try again.' });
  const user = await auth.upsertUser(profile);
  auth.setSession(req, res, user.id);
  res.json({ user: publicUser(user) });
}));

if (config.nameLogin) {
  // Sign in with just a name. The same name (ignoring capitals and extra spaces) is the same account.
  app.post('/api/auth/name', rateLimit(20, 60e3), wrap(async (req, res) => {
    const n = auth.normalizeName(req.body.name);
    if (!n) return res.status(400).json({ error: 'Please type your name.' });
    // Case-insensitive: the account key is the lowercased, single-spaced name.
    const sub = `name:${n.key}`;
    const { rows: found } = await q('SELECT * FROM users WHERE google_sub = $1', [sub]);
    let user = found[0];
    if (!user) user = await auth.upsertUser({ sub, email: null, name: n.full, given: n.given, family: n.family, picture: null });
    auth.setSession(req, res, user.id);
    res.json({ user: publicUser(user), existing: Boolean(found[0]) });
  }));
}

app.post('/api/auth/logout', (req, res) => { auth.clearSession(res); res.json({ ok: true }); });

// ---------- leaderboard ----------
app.get('/api/leaderboard', wrap(async (req, res) => {
  const standings = await getStandings(req.user ? req.user.id : null);
  const totalMeters = standings.reduce((s, r) => s + r.meters, 0);
  res.json({
    phase: challenge.phase(),
    totalMeters,
    walkers: standings.filter((s) => s.meters > 0).length,
    standings: standings.map((s) => ({ ...s, me: req.user ? s.id === req.user.id : false })),
    me: req.user ? positionOf(standings, req.user.id) : null,
  });
}));

// ---------- me ----------
app.get('/api/me', auth.requireUser, wrap(async (req, res) => {
  const { rows: walks } = await q(
    'SELECT id, walk_date AS date, laps, meters, created_at AS "createdAt" FROM walks WHERE user_id = $1 ORDER BY walk_date DESC, id DESC',
    [req.user.id]);
  const standings = await getStandings(req.user.id);
  const { rows: subs } = await q('SELECT COUNT(*)::int AS n FROM push_subscriptions WHERE user_id = $1', [req.user.id]);
  res.json({ user: publicUser(req.user), walks, position: positionOf(standings, req.user.id), pushDevices: subs[0].n });
}));

app.patch('/api/me/settings', auth.requireUser, wrap(async (req, res) => {
  const { remindersOn, reminderHour, onboarded } = req.body;
  const u = req.user;
  const next = {
    on: typeof remindersOn === 'boolean' ? remindersOn : u.reminders_on,
    hour: Number.isInteger(reminderHour) && reminderHour >= 0 && reminderHour <= 23 ? reminderHour : u.reminder_hour,
    onboarded: onboarded === true ? true : u.onboarded,
  };
  const { rows } = await q('UPDATE users SET reminders_on = $2, reminder_hour = $3, onboarded = $4 WHERE id = $1 RETURNING *',
    [u.id, next.on, next.hour, next.onboarded]);
  res.json({ user: publicUser(rows[0]) });
}));

// ---------- another walker's page ----------
app.get('/api/walkers/:id', auth.requireUser, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const standings = await getStandings(req.user.id);
  const pos = positionOf(standings, id);
  if (!pos) return res.status(404).json({ error: 'Not found.' });
  const who = standings.find((s) => s.id === id);
  const { rows: walks } = await q(
    'SELECT walk_date AS date, laps, meters FROM walks WHERE user_id = $1 ORDER BY walk_date DESC, id DESC', [id]);
  res.json({
    walker: { id: who.id, name: who.name, picture: who.picture },
    position: pos, walks, me: positionOf(standings, req.user.id),
  });
}));

// ---------- walks ----------
function validateWalk(body) {
  const today = todayLocal();
  const date = String(body.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'Pick a day.' };
  const earliest = config.allowEarlyLogging ? addDays(today, -60) : challenge.startDate;
  const latest = today < challenge.endDate ? today : challenge.endDate;
  if (date > today) return { error: 'That day hasn’t happened yet.' };
  if (date < earliest || date > latest) return { error: `Laps must be logged between ${challenge.startDate} and ${challenge.endDate}.` };

  // Walks are logged in laps only.
  const laps = Number(body.laps);
  if (!Number.isInteger(laps) || laps < 1 || laps > 250) return { error: 'Laps should be between 1 and 250.' };
  return { date, laps, meters: laps * config.lapMeters };
}

function canEdit() {
  return challenge.phase() !== 'ended' || config.allowEarlyLogging;
}

app.post('/api/walks', auth.requireUser, rateLimit(30, 60e3), wrap(async (req, res) => {
  if (!canEdit()) return res.status(400).json({ error: 'The challenge has ended — results are final.' });
  if (challenge.phase() === 'upcoming' && !config.allowEarlyLogging) {
    return res.status(400).json({ error: `Logging opens ${challenge.startDate}.` });
  }
  const v = validateWalk(req.body);
  if (v.error) return res.status(400).json({ error: v.error });

  const before = await getStandings(req.user.id);
  const beforePos = positionOf(before, req.user.id);
  const { rows } = await q(
    'INSERT INTO walks (user_id, walk_date, laps, meters) VALUES ($1, $2, $3, $4) RETURNING id, walk_date AS date, laps, meters',
    [req.user.id, v.date, v.laps, v.meters]);
  const after = await getStandings(req.user.id);
  const afterPos = positionOf(after, req.user.id);

  const passed = before
    .filter((s) => s.id !== req.user.id && s.meters > beforePos.meters && s.meters < afterPos.meters)
    .map((s) => s.name);
  const idx = after.findIndex((s) => s.id === req.user.id);
  const around = after.slice(Math.max(0, idx - 1), idx + 2).map((s) => ({ ...s, me: s.id === req.user.id }));

  res.json({ walk: rows[0], before: beforePos, after: afterPos, passed, around });
}));

app.delete('/api/walks/:id', auth.requireUser, wrap(async (req, res) => {
  if (!canEdit()) return res.status(400).json({ error: 'The challenge has ended — results are final.' });
  const { rowCount } = await q('DELETE FROM walks WHERE id = $1 AND user_id = $2', [Number(req.params.id), req.user.id]);
  if (!rowCount) return res.status(404).json({ error: 'Not found.' });
  res.json({ ok: true });
}));

// ---------- push ----------
app.post('/api/push/subscribe', auth.requireUser, wrap(async (req, res) => {
  await push.saveSubscription(req.user.id, req.body.subscription);
  res.json({ ok: true });
}));

app.post('/api/push/unsubscribe', auth.requireUser, wrap(async (req, res) => {
  await push.removeSubscription(req.user.id, String(req.body.endpoint || ''));
  res.json({ ok: true });
}));

app.post('/api/push/test', auth.requireUser, rateLimit(5, 60e3), wrap(async (req, res) => {
  const standings = await getStandings(req.user.id);
  const msg = push.dailyMessage(positionOf(standings, req.user.id), false);
  const sent = await push.sendToUser(req.user.id, { ...msg, url: '/#/home', tag: 'test' });
  res.json({ sent });
}));

// ---------- admin ----------
// Password-protected with the browser's built-in sign-in box (HTTP Basic auth over HTTPS).
const crypto = require('crypto');
const adminFails = new Map();
const sameText = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());
function adminAuth(req, res, next) {
  if (!config.adminUser || !config.adminPassword) return res.status(404).send('Not found');
  const ip = req.ip;
  const fails = (adminFails.get(ip) || []).filter((t) => Date.now() - t < 15 * 60e3);
  if (fails.length >= 10) return res.status(429).send('Too many attempts. Try again in 15 minutes.');
  const [scheme, b64] = String(req.headers.authorization || '').split(' ');
  if (scheme === 'Basic' && b64) {
    const [u, ...p] = Buffer.from(b64, 'base64').toString().split(':');
    if (sameText(u, config.adminUser) && sameText(p.join(':'), config.adminPassword)) { adminFails.delete(ip); return next(); }
    fails.push(Date.now()); adminFails.set(ip, fails);
  }
  res.set('WWW-Authenticate', 'Basic realm="Track Challenge admin", charset="UTF-8"');
  res.status(401).send('Sign-in required.');
}

const pubDir = require('path').join(__dirname, '..', 'public');
app.get(['/admin', '/admin/'], adminAuth, (req, res) => { res.set('Cache-Control', 'no-store'); res.sendFile(require('path').join(pubDir, 'admin', 'index.html')); });
app.use('/api/admin', adminAuth);

app.get('/api/admin/users', wrap(async (req, res) => {
  const { rows } = await q(`
    SELECT u.id, u.full_name AS "fullName", u.display_name AS name, u.google_sub AS sub,
           u.reminders_on AS "remindersOn", u.reminder_hour AS "reminderHour", u.created_at AS "createdAt",
           COALESCE(SUM(w.meters), 0)::int AS meters, COUNT(w.id)::int AS walks, MAX(w.walk_date) AS "lastWalk",
           (SELECT COUNT(*) FROM push_subscriptions p WHERE p.user_id = u.id)::int AS devices
      FROM users u LEFT JOIN walks w ON w.user_id = u.id
     GROUP BY u.id ORDER BY meters DESC, u.display_name ASC`);
  res.json({
    users: rows.map(({ sub, ...r }) => ({ ...r, signIn: sub.startsWith('name:') ? 'name' : sub.startsWith('dev:') ? 'test' : 'google' })),
    lapMeters: config.lapMeters,
  });
}));

app.get('/api/admin/users/:id/walks', wrap(async (req, res) => {
  const { rows } = await q('SELECT id, walk_date AS date, laps, meters, created_at AS "createdAt" FROM walks WHERE user_id = $1 ORDER BY walk_date DESC, id DESC', [Number(req.params.id)]);
  res.json({ walks: rows });
}));

app.patch('/api/admin/users/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const n = auth.normalizeName(req.body.fullName);
  if (!n) return res.status(400).json({ error: 'Type a name with at least 2 letters.' });
  const { rows: cur } = await q('SELECT * FROM users WHERE id = $1', [id]);
  if (!cur[0]) return res.status(404).json({ error: 'User not found.' });
  // Name sign-in accounts move to the new name, so the person signs in with it from now on.
  const isName = cur[0].google_sub.startsWith('name:');
  const sub = isName ? `name:${n.key}` : cur[0].google_sub;
  if (isName) {
    const { rows: clash } = await q('SELECT id FROM users WHERE google_sub = $1 AND id <> $2', [sub, id]);
    if (clash.length) return res.status(409).json({ error: 'Someone else already uses that name.' });
  }
  const { rows } = await q('UPDATE users SET full_name = $2, display_name = $3, google_sub = $4 WHERE id = $1 RETURNING id',
    [id, n.full, auth.shortName(n.given, n.family, n.full), sub]);
  res.json({ ok: true, id: rows[0].id });
}));

app.delete('/api/admin/users/:id', wrap(async (req, res) => {
  const { rowCount } = await q('DELETE FROM users WHERE id = $1', [Number(req.params.id)]);
  if (!rowCount) return res.status(404).json({ error: 'User not found.' });
  res.json({ ok: true });
}));

app.delete('/api/admin/walks/:id', wrap(async (req, res) => {
  const { rowCount } = await q('DELETE FROM walks WHERE id = $1', [Number(req.params.id)]);
  if (!rowCount) return res.status(404).json({ error: 'Not found.' });
  res.json({ ok: true });
}));

// ---------- static app ----------
const pub = path.join(__dirname, '..', 'public');
app.get(['/demo', '/demo/'], (req, res) => { res.set('Cache-Control', 'no-cache'); res.sendFile(path.join(pub, 'demo', 'index.html')); });
app.get('/sw.js', (req, res) => { res.set('Cache-Control', 'no-cache'); res.sendFile(path.join(pub, 'sw.js')); });
const BUILD = (process.env.RAILWAY_GIT_COMMIT_SHA || String(Date.now())).slice(0, 10);
const indexHtml = require('fs').readFileSync(path.join(pub, 'index.html'), 'utf8')
  .replace('href="/styles.css"', `href="/styles.css?v=${BUILD}"`)
  .replace('src="/app.js"', `src="/app.js?v=${BUILD}"`);
const sendIndex = (req, res) => { res.set('Cache-Control', 'no-cache'); res.type('html').send(indexHtml); };
app.get(['/', '/index.html'], sendIndex);
app.use(express.static(pub, {
  setHeaders: (res, file) => {
    if (/\.(html|webmanifest|js|css)$/.test(file)) res.set('Cache-Control', 'no-cache');
    else res.set('Cache-Control', 'public, max-age=3600');
  },
}));
app.get('/health', (req, res) => res.json({ ok: true }));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.get('*', sendIndex);

app.use((err, req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

/** One-time tidy: rebuild short names from full names (fixes ones broken by emoji in a last name). */
async function fixDisplayNames() {
  const { rows } = await q("SELECT id, full_name, display_name FROM users WHERE full_name IS NOT NULL");
  for (const u of rows) {
    const [given, ...rest] = u.full_name.split(' ');
    const next = auth.shortName(given, rest.join(' '), u.full_name);
    if (next && next !== u.display_name) {
      await q('UPDATE users SET display_name = $1 WHERE id = $2', [next, u.id]);
      console.log(`[names] ${JSON.stringify(u.display_name)} → ${JSON.stringify(next)}`);
    }
  }
}

migrate()
  .then(() => fixDisplayNames().catch((e) => console.error('[names] tidy failed', e)))
  .then(() => {
    app.listen(config.port, () => console.log(`Track Challenge running on :${config.port}`));
    push.startScheduler();
  })
  .catch((e) => { console.error('Database setup failed:', e); process.exit(1); });
