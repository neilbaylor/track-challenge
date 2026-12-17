const { Pool, types } = require('pg');
const config = require('./config');

// Return DATE columns as plain 'YYYY-MM-DD' strings (no time-zone surprises).
types.setTypeParser(1082, (v) => v);

const needsSsl = /railway|rlwy|amazonaws|render|neon|supabase/.test(config.databaseUrl) && !/sslmode=disable/.test(config.databaseUrl);
const internal = /\.railway\.internal/.test(config.databaseUrl);

const pool = new Pool({
  connectionString: config.databaseUrl,
  ssl: needsSsl && !internal ? { rejectUnauthorized: false } : undefined,
  max: 10,
});

const q = (text, params) => pool.query(text, params);

async function migrate() {
  await q(`
    CREATE TABLE IF NOT EXISTS users (
      id            SERIAL PRIMARY KEY,
      google_sub    TEXT UNIQUE NOT NULL,
      email         TEXT,
      full_name     TEXT,
      display_name  TEXT NOT NULL,
      picture       TEXT,
      reminders_on  BOOLEAN NOT NULL DEFAULT TRUE,
      reminder_hour SMALLINT NOT NULL DEFAULT 18 CHECK (reminder_hour BETWEEN 0 AND 23),
      onboarded     BOOLEAN NOT NULL DEFAULT FALSE,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS walks (
      id         SERIAL PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      walk_date  DATE NOT NULL,
      laps       INTEGER CHECK (laps IS NULL OR laps > 0),
      meters     INTEGER NOT NULL CHECK (meters > 0),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS walks_user_idx ON walks(user_id);

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id         SERIAL PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint   TEXT UNIQUE NOT NULL,
      p256dh     TEXT NOT NULL,
      auth       TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS sent_notifications (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind    TEXT NOT NULL,
      day     DATE NOT NULL,
      PRIMARY KEY (user_id, kind, day)
    );
  `);
}

module.exports = { pool, q, migrate };
