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
    devLogin: config.devLogin,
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

if (config.devLogin) {
  // Local testing only: sign in with just a name.
  app.post('/api/auth/dev', wrap(async (req, res) => {
    const name = String(req.body.name || 'Test Walker').slice(0, 60);
    const [given, ...rest] = name.split(' ');
    const user = await auth.upsertUser({ sub: `dev:${name.toLowerCase()}`, email: null, name, given, family: rest.join(' '), picture: null });
    auth.setSession(req, res, user.id);
    res.json({ user: publicUser(user) });
  }));
}

app.post('/api/auth/logout', (req, res) => { auth.clearSession(res); res.json({ ok: true }); });

// ---------- leaderboard ----------
app.get('/api/leaderboard', wrap(async (req, res) => {
  const standings = await getStandings();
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
  const standings = await getStandings();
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
  const standings = await getStandings();
  const pos = positionOf(standings, id);
  if (!pos) return res.status(404).json({ error: 'Walker not found.' });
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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'Pick a day for this walk.' };
  const earliest = config.allowEarlyLogging ? addDays(today, -60) : challenge.startDate;
  const latest = today < challenge.endDate ? today : challenge.endDate;
  if (date > today) return { error: 'That day hasn’t happened yet.' };
  if (date < earliest || date > latest) return { error: `Walks must be between ${challenge.startDate} and ${challenge.endDate}.` };

  if (body.laps != null) {
    const laps = Number(body.laps);
    if (!Number.isInteger(laps) || laps < 1 || laps > 250) return { error: 'Laps should be between 1 and 250.' };
    return { date, laps, meters: laps * config.lapMeters };
  }
  const k = Number(body.km);
  if (!Number.isFinite(k) || k < 0.05 || k > 50) return { error: 'Distance should be between 0.1 and 50 km.' };
  return { date, laps: null, meters: Math.round(k * 1000) };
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

  const before = await getStandings();
  const beforePos = positionOf(before, req.user.id);
  const { rows } = await q(
    'INSERT INTO walks (user_id, walk_date, laps, meters) VALUES ($1, $2, $3, $4) RETURNING id, walk_date AS date, laps, meters',
    [req.user.id, v.date, v.laps, v.meters]);
  const after = await getStandings();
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
  if (!rowCount) return res.status(404).json({ error: 'Walk not found.' });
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
  const standings = await getStandings();
  const msg = push.dailyMessage(positionOf(standings, req.user.id), false);
  const sent = await push.sendToUser(req.user.id, { ...msg, url: '/#/home', tag: 'test' });
  res.json({ sent });
}));

// ---------- static app ----------
const pub = path.join(__dirname, '..', 'public');
app.get('/sw.js', (req, res) => { res.set('Cache-Control', 'no-cache'); res.sendFile(path.join(pub, 'sw.js')); });
app.use(express.static(pub, {
  setHeaders: (res, file) => {
    if (file.endsWith('.html') || file.endsWith('.webmanifest')) res.set('Cache-Control', 'no-cache');
    else res.set('Cache-Control', 'public, max-age=3600');
  },
}));
app.get('/health', (req, res) => res.json({ ok: true }));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.get('*', (req, res) => res.sendFile(path.join(pub, 'index.html')));

app.use((err, req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

migrate()
  .then(() => {
    app.listen(config.port, () => console.log(`Track Challenge running on :${config.port}`));
    push.startScheduler();
  })
  .catch((e) => { console.error('Database setup failed:', e); process.exit(1); });
