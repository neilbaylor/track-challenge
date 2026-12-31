// Web push: subscriptions, sending, and the once-a-day reminder scheduler.
const webpush = require('web-push');
const config = require('./config');
const { q } = require('./db');
const { zonedParts, addDays, challenge } = require('./time');
const { getStandings, positionOf } = require('./standings');

const enabled = Boolean(config.vapidPublicKey && config.vapidPrivateKey);
if (enabled) webpush.setVapidDetails(config.vapidSubject, config.vapidPublicKey, config.vapidPrivateKey);
else console.warn('[push] VAPID keys not set — reminders are off. Run `npm run vapid` and add the keys.');

const km = (m) => (m / 1000).toFixed(1);

async function saveSubscription(userId, sub) {
  if (!sub || !sub.endpoint || !sub.keys) throw new Error('Bad subscription');
  await q(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
    [userId, sub.endpoint, sub.keys.p256dh, sub.keys.auth]
  );
}

async function removeSubscription(userId, endpoint) {
  await q('DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2', [userId, endpoint]);
}

async function sendToUser(userId, payload) {
  if (!enabled) return 0;
  const { rows } = await q('SELECT * FROM push_subscriptions WHERE user_id = $1', [userId]);
  let sent = 0;
  for (const s of rows) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 6 * 3600 });
      sent++;
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) await q('DELETE FROM push_subscriptions WHERE id = $1', [s.id]);
      else console.error('[push] send failed', err.statusCode || err.message);
    }
  }
  return sent;
}

/** Raffle entries: one for every full km. */
const entries = (m) => Math.floor(m / 1000);
const tickets = (n) => `🎟 ${n} raffle ${n === 1 ? 'entry' : 'entries'}`;

/** The daily message, written from where this person stands right now. Kept short for lock screens. */
function dailyMessage(pos, isLastDay, isFirstDay) {
  if ((!pos || pos.meters === 0) && isFirstDay) return { title: 'Track Challenge starts today!', body: 'Laps count from today. Every km earns a raffle entry 🎟' };
  if (!pos || pos.meters === 0) {
    return { title: isLastDay ? 'Last day of the challenge!' : 'The track is waiting', body: 'Every km earns a raffle entry 🎟' };
  }
  const title = `You’re #${pos.rank} · ${km(pos.meters)} km`;
  const t = tickets(entries(pos.meters));
  if (isLastDay) return { title: 'Last day — final push!', body: `You’re #${pos.rank} · ${t}. Ends tonight.` };
  if (!pos.ahead) return { title, body: `Still leading. ${t}` };
  const gap = (Math.ceil((pos.ahead.gapMeters + 1) / 100) / 10).toFixed(1);
  return { title, body: `${gap} km to pass ${pos.ahead.name.replace(/\.$/, '').split(' ')[0]}. ${t}` };
}

/** Heads-up before the start: 2 days out and the day before. */
function preStartMessage(daysLeft) {
  if (daysLeft === 1) return { title: 'Track Challenge starts tomorrow!', body: 'Laps count from tomorrow. Every km earns a raffle entry 🎟' };
  return { title: `Track Challenge starts in ${daysLeft} days`, body: 'Get ready to log your laps. Every km earns a raffle entry 🎟' };
}

/** Records a send so it never happens twice. Returns false if already sent. */
async function claim(userId, kind, day) {
  const { rowCount } = await q('INSERT INTO sent_notifications (user_id, kind, day) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [userId, kind, day]);
  return rowCount === 1;
}

async function tick() {
  if (!enabled) return;
  const now = zonedParts();
  const today = now.date;
  const inWindow = today >= challenge.startDate && today <= challenge.endDate;
  const finalDay = addDays(challenge.endDate, 1);
  const heads = today === addDays(challenge.startDate, -2) ? 2 : today === addDays(challenge.startDate, -1) ? 1 : 0;

  if (heads) {
    // Pre-start heads-up, at each person's usual reminder hour.
    const { rows: due } = await q(
      `SELECT DISTINCT u.id FROM users u JOIN push_subscriptions p ON p.user_id = u.id
        WHERE u.reminders_on AND u.reminder_hour = $1`, [now.hour]);
    for (const { id } of due) {
      if (!(await claim(id, 'prestart', today))) continue;
      await sendToUser(id, { ...preStartMessage(heads), url: '/#/home', tag: 'daily' });
    }
  } else if (inWindow) {
    const { rows: due } = await q(
      `SELECT DISTINCT u.id FROM users u JOIN push_subscriptions p ON p.user_id = u.id
        WHERE u.reminders_on AND u.reminder_hour = $1`, [now.hour]);
    if (!due.length) return;
    for (const { id } of due) {
      if (!(await claim(id, 'daily', today))) continue;
      const msg = dailyMessage(positionOf(await getStandings(id), id), today === challenge.endDate, today === challenge.startDate);
      await sendToUser(id, { ...msg, url: '/#/home', tag: 'daily' });
    }
  } else if (today === finalDay && now.hour >= config.finalResultsHour) {
    const { rows: due } = await q(
      `SELECT DISTINCT u.id FROM users u JOIN push_subscriptions p ON p.user_id = u.id WHERE u.reminders_on`);
    if (!due.length) return;
    const standings = await getStandings();
    const winner = standings[0];
    for (const { id } of due) {
      if (!(await claim(id, 'final', today))) continue;
      const pos = positionOf(await getStandings(id), id);
      const body = pos && pos.meters >= 1000
        ? `You finished #${pos.rank} · 🎟 ${entries(pos.meters)} ${entries(pos.meters) === 1 ? 'entry' : 'entries'} in the draw`
        : pos && pos.meters > 0 ? `You finished #${pos.rank} of ${pos.total}. Thanks for taking part!`
        : `${winner ? winner.name + ' took first.' : ''} Thanks for being part of it!`;
      await sendToUser(id, { title: 'Final results are in', body, url: '/#/home', tag: 'final' });
    }
  }
}

function startScheduler() {
  const run = () => tick().catch((e) => console.error('[push] tick failed', e));
  setTimeout(run, 5000);
  setInterval(run, 5 * 60 * 1000); // every 5 minutes — reminders go out within ~5 min of each person's hour
}

module.exports = { enabled, saveSubscription, removeSubscription, sendToUser, dailyMessage, preStartMessage, startScheduler };
