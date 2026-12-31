// All settings come from environment variables (set them in Railway → Variables).
const env = process.env;

const bool = (v) => ['1', 'true', 'yes', 'on'].includes(String(v || '').toLowerCase());

const config = {
  port: Number(env.PORT || 3000),
  isProd: env.NODE_ENV === 'production',
  databaseUrl: env.DATABASE_URL || 'postgres://localhost:5432/track_challenge',

  // Google sign-in (OAuth 2.0 Web client ID from Google Cloud Console)
  googleClientId: env.GOOGLE_CLIENT_ID || '',

  // Used to sign the login cookie. Any long random string.
  sessionSecret: env.SESSION_SECRET || 'dev-only-secret-change-me',

  // Web push (generate with `npm run vapid`)
  vapidPublicKey: env.VAPID_PUBLIC_KEY || '',
  vapidPrivateKey: env.VAPID_PRIVATE_KEY || '',
  vapidSubject: env.VAPID_SUBJECT || 'mailto:organizer@example.com',

  // The competition, in Toronto local time
  timeZone: env.CHALLENGE_TZ || 'America/Toronto',
  startAt: env.CHALLENGE_START_AT || '2027-01-08T00:00',
  endAt: env.CHALLENGE_END_AT || '2027-02-08T23:59',
  lapMeters: Number(env.LAP_METERS || 200),
  venueName: env.VENUE_NAME || 'Variety Village',

  // When the "final results" notification goes out (hour of the day after the end, local time)
  finalResultsHour: Number(env.FINAL_RESULTS_HOUR || 10),

  // Admin page at /admin (both must be set, otherwise /admin is off)
  adminUser: env.ADMIN_USER || '',
  adminPassword: env.ADMIN_PASSWORD || '',
  // Comma-separated full names kept off the leaderboard and counts (e.g. the organizer). They still see themselves.
  hiddenNames: String(env.HIDDEN_USERS || '').split(',').map((n) => n.replace(/\s+/g, ' ').trim().toLowerCase()).filter(Boolean),

  // Testing switch — leave off in production
  allowEarlyLogging: bool(env.ALLOW_EARLY_LOGGING),
  // Sign in by typing your name. On by default whenever Google sign-in isn't set up.
  nameLogin: !env.GOOGLE_CLIENT_ID || bool(env.NAME_LOGIN) || bool(env.DEV_LOGIN),
};

if (!env.DATABASE_URL && (config.isProd || env.RAILWAY_ENVIRONMENT)) {
  console.error('[config] DATABASE_URL is not set on this service. In Railway: open this app service → Variables → add DATABASE_URL=${{Postgres.DATABASE_URL}} (use your database service\'s exact name).');
}
if (env.DATABASE_URL && !/^postgres(ql)?:\/\//.test(env.DATABASE_URL.trim())) {
  console.error('[config] DATABASE_URL is not a postgres:// address. It looks like "' + env.DATABASE_URL.slice(0, 40) + '". The Railway reference did not resolve — check the database service name and type ${{ to pick it from the list.');
}
if (config.isProd && config.sessionSecret === 'dev-only-secret-change-me') {
  console.warn('[config] SESSION_SECRET is not set — set it in Railway before going live.');
}

module.exports = config;
