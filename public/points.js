// Points and winning streaks. Pure functions: app.js handles storage and display.

export const POINTS = { // [win, draw]
  online: [15, 5], friend: [10, 3], hard: [20, 7], medium: [10, 3], easy: [5, 1],
};
export const streakBonus = (streak) => Math.min(10, 2 * Math.max(0, streak - 1));

const EMPTY = { points: 0, streak: 0, best: 0, wins: 0, draws: 0, losses: 0, seen: [] };

/** Reads saved stats, ignoring anything damaged. */
export function parseStats(json) {
  let saved;
  try { saved = JSON.parse(json); } catch { /* start fresh */ }
  const stats = { ...EMPTY, seen: [] };
  for (const key of Object.keys(EMPTY)) {
    if (key !== 'seen' && Number.isSafeInteger(saved?.[key]) && saved[key] >= 0) stats[key] = saved[key];
  }
  if (Array.isArray(saved?.seen)) stats.seen = saved.seen.filter((id) => typeof id === 'string');
  return stats;
}

/**
 * Adds a finished game. outcome: 'win' | 'draw' | 'loss'. Give online games an id
 * so that seeing the same result again after a reload doesn't count twice.
 * Practice games (undo was used) earn nothing, but losing one still ends a streak.
 * Returns { stats, message }.
 */
export function score(stats, { kind, outcome, practice = false, id = null }) {
  if (id && stats.seen.includes(id)) return { stats, message: '' };
  const next = { ...stats, seen: id ? [...stats.seen, id].slice(-30) : stats.seen };
  if (practice && outcome !== 'loss') return { stats: next, message: 'Practice game: no points after using undo.' };

  if (outcome === 'loss') {
    next.losses++;
    next.streak = 0;
    return { stats: next, message: stats.streak > 1 ? `Your streak of ${stats.streak} wins has ended.` : '' };
  }
  const [win, draw] = POINTS[kind];
  if (outcome === 'draw') {
    next.draws++;
    next.points += draw;
    return { stats: next, message: `+${draw} point${draw === 1 ? '' : 's'}` };
  }
  next.wins++;
  next.streak++;
  next.best = Math.max(next.best, next.streak);
  const earned = win + streakBonus(next.streak);
  next.points += earned;
  return { stats: next, message: `+${earned} points` + (next.streak > 1 ? `, ${next.streak} wins in a row!` : '') };
}
