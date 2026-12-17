// Small helpers for working in the challenge's local time zone (Toronto) without extra libraries.
const config = require('./config');

const partsFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: config.timeZone,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

/** Wall-clock parts of an instant in the challenge time zone. */
function zonedParts(date = new Date()) {
  const p = Object.fromEntries(partsFmt.formatToParts(date).map((x) => [x.type, x.value]));
  return {
    year: +p.year, month: +p.month, day: +p.day,
    hour: +p.hour, minute: +p.minute, second: +p.second,
    date: `${p.year}-${p.month}-${p.day}`,
  };
}

/** "YYYY-MM-DDTHH:mm" in local time → Date (UTC instant). */
function zonedToDate(local) {
  const [d, t = '00:00'] = local.split('T');
  const [y, m, day] = d.split('-').map(Number);
  const [hh, mm] = t.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, day, hh, mm);
  // Find the zone offset at that moment and correct for it (twice handles DST edges).
  let ts = guess;
  for (let i = 0; i < 2; i++) {
    const p = zonedParts(new Date(ts));
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    ts = guess - (asUtc - ts);
  }
  return new Date(ts);
}

function todayLocal() { return zonedParts().date; }

function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

const challenge = {
  startDate: config.startAt.slice(0, 10),
  endDate: config.endAt.slice(0, 10),
  get startInstant() { return zonedToDate(config.startAt); },
  get endInstant() { return zonedToDate(config.endAt); },
  phase(now = new Date()) {
    if (now < this.startInstant) return 'upcoming';
    if (now <= this.endInstant) return 'live';
    return 'ended';
  },
};

module.exports = { zonedParts, zonedToDate, todayLocal, addDays, challenge };
