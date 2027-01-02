import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LESSONS, lessonBoard, lessonMove } from '../public/lessons.js';

/** Breadth-first search for the shortest solution. */
function solve(lesson) {
  let layer = [{ chess: lessonBoard(lesson.fen), stars: lesson.stars ?? [] }];
  const seen = new Set();
  for (let n = 1; n <= 8 && layer.length; n++) {
    const next = [];
    for (const at of layer) {
      for (const m of at.chess.moves({ verbose: true })) {
        if (lesson.piece && m.piece !== lesson.piece) continue;
        const r = lessonMove(lesson, { chess: lessonBoard(at.chess.fen()), stars: at.stars }, m.from, m.to, m.promotion);
        if (r.state === 'done') return n;
        const key = r.chess.fen().split(' ')[0] + r.stars;
        if (r.state === 'going' && !seen.has(key)) { seen.add(key); next.push(r); }
      }
    }
    layer = next;
  }
  return null;
}

for (const lesson of LESSONS.filter((l) => l.task)) {
  test(`can be solved: ${lesson.title}`, () => assert.ok(solve(lesson)));
}

test('wrong moves are explained', () => {
  const by = (title) => LESSONS.find((l) => l.title.startsWith(title));
  const play = (l, from, to) => lessonMove(l, { chess: lessonBoard(l.fen), stars: l.stars ?? [] }, from, to);
  assert.match(play(by('Stalemate'), 'g1', 'g6').note, /^Stalemate!/);
  assert.equal(play(by('Stalemate'), 'g1', 'g7').state, 'done');
  assert.equal(play(by('Castling'), 'e1', 'e2').state, 'wrong');
  assert.equal(play(by('Castling'), 'e1', 'c1').state, 'done');
  assert.match(play(by('Check'), 'b5', 'e2').note, /blocked/);
  assert.throws(() => play(by('The king'), 'e1', 'e3'));
});
