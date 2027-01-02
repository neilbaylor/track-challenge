// Google sign-in + a small signed-cookie session (no session table needed).
const crypto = require('crypto');
const { OAuth2Client } = require('google-auth-library');
const config = require('./config');
const { q } = require('./db');

const COOKIE = 'tc_session';
const MAX_AGE_DAYS = 365;
const googleClient = new OAuth2Client();

const b64 = (s) => Buffer.from(s).toString('base64url');
const sign = (data) => crypto.createHmac('sha256', config.sessionSecret).update(data).digest('base64url');

function makeToken(userId) {
  const payload = b64(JSON.stringify({ uid: userId, exp: Date.now() + MAX_AGE_DAYS * 864e5 }));
  return `${payload}.${sign(payload)}`;
}

function readToken(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = sign(payload);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return data.exp > Date.now() ? data.uid : null;
  } catch { return null; }
}

function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}

function setSession(req, res, userId) {
  res.cookie(COOKIE, makeToken(userId), {
    httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: MAX_AGE_DAYS * 864e5, path: '/',
  });
}

function clearSession(res) { res.clearCookie(COOKIE, { path: '/' }); }

/** Attaches req.user (or null). */
async function loadUser(req, _res, next) {
  req.user = null;
  const uid = readToken(parseCookies(req.headers.cookie)[COOKIE]);
  if (uid) {
    const { rows } = await q('SELECT * FROM users WHERE id = $1', [uid]);
    req.user = rows[0] || null;
  }
  next();
}

function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  next();
}

/** "Priya Sharma" → "Priya S." — keeps the leaderboard friendly but not too personal. */
/** First real letter of a string (skips emoji and symbols; safe for characters outside the BMP). */
const firstLetter = (s) => { const m = String(s || '').match(/\p{L}/u); return m ? m[0].toLocaleUpperCase() : ''; };

const PICTO = /\p{Extended_Pictographic}/u;
const graphemes = (s) => (typeof Intl !== 'undefined' && Intl.Segmenter
  ? Array.from(new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(s), (x) => x.segment)
  : Array.from(s));

/**
 * Leaderboard name: first name + last initial, keeping any emoji people add.
 * "Neil Moore" → "Neil M." · "Rolly 🏃" → "Rolly 🏃" · "Rolly 🏃 Smith" → "Rolly 🏃 S." · "Ana de la Cruz" → "Ana D."
 */
function shortName(given, family, full, email) {
  const first = (given || (full || '').split(' ')[0] || (email || 'Walker').split('@')[0]).trim();
  const last = (family || (full || '').split(' ').slice(1).join(' ')).trim();
  const parts = [first];
  let initialDone = false;
  for (const word of last.split(' ').filter(Boolean)) {
    if (!firstLetter(word)) { parts.push(word); continue; }            // emoji-only word: keep it whole
    const emoji = graphemes(word).filter((g) => PICTO.test(g)).join(''); // emoji stuck to a word, e.g. "Smith🏃"
    if (!initialDone) { parts.push(`${firstLetter(word)}.`); initialDone = true; }
    if (emoji) parts.push(emoji);
  }
  // Trim to 40 whole characters (never cut an emoji in half).
  const out = [];
  let len = 0;
  for (const g of graphemes(parts.join(' '))) { if (len + g.length > 40) break; out.push(g); len += g.length; }
  return out.join('');
}

/**
 * Clean up a typed name. `key` is what identifies an account: lowercased, single-spaced,
 * so "Neil Moore", "neil moore" and "  NEIL   MOORE " are the same person on any browser.
 */
function normalizeName(raw) {
  const clean = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (clean.replace(/[^\p{L}]/gu, '').length < 2) return null;
  const key = clean.toLowerCase();
  const full = key.replace(/(^|[\s'-])(\p{L})/gu, (m, sep, ch) => sep + ch.toUpperCase());
  const [given, ...rest] = full.split(' ');
  return { key, full, given, family: rest.join(' ') };
}

async function upsertUser({ sub, email, name, given, family, picture }) {
  const display = shortName(given, family, name, email);
  const { rows } = await q(
    `INSERT INTO users (google_sub, email, full_name, display_name, picture)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (google_sub) DO UPDATE SET email = EXCLUDED.email, full_name = EXCLUDED.full_name,
       display_name = EXCLUDED.display_name, picture = EXCLUDED.picture
     RETURNING *`,
    [sub, email, name, display, picture]
  );
  return rows[0];
}

async function verifyGoogleCredential(credential) {
  const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: config.googleClientId });
  const p = ticket.getPayload();
  if (!p || !p.sub) throw new Error('Invalid Google token');
  return { sub: p.sub, email: p.email, name: p.name, given: p.given_name, family: p.family_name, picture: p.picture };
}

module.exports = { loadUser, requireUser, setSession, clearSession, upsertUser, verifyGoogleCredential, shortName, normalizeName };
