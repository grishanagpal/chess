import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess, DEFAULT_POSITION } from 'chess.js';
import { Engine, chooseMove } from '../public/engine.js';

function perft(engine, depth) {
  if (!depth) return 1;
  let n = 0;
  for (const m of engine.moves()) if (engine.make(m)) { n += perft(engine, depth - 1); engine.undo(); }
  return n;
}

// Published node counts: https://www.chessprogramming.org/Perft_Results
for (const [fen, depth, nodes] of [
  [DEFAULT_POSITION, 4, 197281],
  ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', 3, 97862],
  ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', 4, 43238],
  ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', 3, 9467],
]) test(`move generation: ${fen}`, () => {
  const engine = new Engine(fen), key = engine.key();
  assert.equal(perft(engine, depth), nodes);
  assert.equal(engine.key(), key, 'undo restores the position');
});

test('finds mates and wins material', () => {
  assert.equal(chooseMove(Array(7).fill('6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1'), 'hard', 300).to, 'a8');
  const two = new Chess('7k/8/8/8/8/8/R7/1R4K1 w - - 0 1'); // mate in two
  for (let i = 0; i < 3 && !two.isGameOver(); i++) two.move(chooseMove(Array(7).fill(two.fen()), 'hard', 500));
  assert.ok(two.isCheckmate());
  assert.equal(chooseMove(['4k3/8/8/3q4/8/8/3R4/4K3 w - - 0 1'], 'medium').to, 'd5');
});

test('every level plays only legal moves', () => {
  for (const level of ['easy', 'medium', 'hard']) {
    const chess = new Chess(), fens = [chess.fen()];
    for (let i = 0; i < 60 && !chess.isGameOver(); i++) {
      chess.move(chooseMove(fens, i % 2 ? 'easy' : level, 20)); // throws if illegal
      fens.push(chess.fen());
    }
  }
});
