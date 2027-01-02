import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStats, score } from '../public/points.js';

const play = (stats, ...games) => games.reduce((s, g) => score(s, g).stats, stats);
const win = { kind: 'medium', outcome: 'win' }, loss = { kind: 'medium', outcome: 'loss' }, draw = { kind: 'medium', outcome: 'draw' };

test('wins earn points plus a capped streak bonus', () => {
  assert.equal(play(parseStats(null), win, win, win).points, 10 + 12 + 14);
  assert.equal(score({ ...parseStats(null), streak: 50 }, win).stats.points, 20);
});
test('a draw keeps the streak, a loss ends it but keeps the best', () => {
  const s = play(parseStats(null), win, win, draw);
  assert.equal(s.streak, 2);
  const after = play(s, loss);
  assert.deepEqual([after.streak, after.best, after.points], [0, 2, s.points]);
});
test('the same online game counts once', () => {
  const g = { kind: 'online', outcome: 'win', id: 'x' };
  assert.equal(play(parseStats(null), g, g).points, 15);
});
test('practice wins earn nothing, practice losses still end the streak', () => {
  const s = play(parseStats(null), win, { ...win, practice: true });
  assert.deepEqual([s.points, s.streak], [10, 1]);
  assert.equal(play(s, { ...loss, practice: true }).streak, 0);
});
test('damaged saves are ignored', () => {
  for (const bad of ['', '{', 'null', '[]', '{"points":"9","streak":-1,"seen":5}']) assert.equal(parseStats(bad).points, 0);
  assert.equal(parseStats('{"points":7}').points, 7);
});
