const { q } = require('./db');
const config = require('./config');

const nameKey = (n) => String(n || '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Everyone who has signed up, ranked by total meters.
 * Ties share a rank; within a tie, whoever got there first is listed first.
 * People in HIDDEN_USERS are left out — except for viewerId, who always sees themselves.
 */
async function getStandings(viewerId = null) {
  const { rows } = await q(`
    SELECT u.id, u.display_name AS name, u.full_name, u.picture,
           COALESCE(SUM(w.meters), 0)::int AS meters,
           COUNT(DISTINCT w.walk_date)::int AS walks, -- days with laps logged
           MAX(w.created_at) AS last_walk
      FROM users u
      LEFT JOIN walks w ON w.user_id = u.id
     GROUP BY u.id
     ORDER BY meters DESC, last_walk ASC NULLS LAST, u.display_name ASC`);
  const hidden = new Set(config.hiddenNames);
  const visible = hidden.size ? rows.filter((r) => r.id === viewerId || !hidden.has(nameKey(r.full_name))) : rows;
  let rank = 0;
  let prev = null;
  return visible.map((r, i) => {
    if (r.meters !== prev) { rank = i + 1; prev = r.meters; }
    return { id: r.id, name: r.name, picture: r.picture, meters: r.meters, walks: r.walks, rank };
  });
}

/** Rank info + the person just ahead for one user. */
function positionOf(standings, userId) {
  const i = standings.findIndex((s) => s.id === userId);
  if (i < 0) return null;
  const me = standings[i];
  const ahead = standings.slice(0, i).reverse().find((s) => s.meters > me.meters) || null;
  return {
    rank: me.rank,
    meters: me.meters,
    walks: me.walks,
    total: standings.length,
    ahead: ahead ? { name: ahead.name, rank: ahead.rank, gapMeters: ahead.meters - me.meters } : null,
  };
}

module.exports = { getStandings, positionOf };
