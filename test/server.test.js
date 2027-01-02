import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const PORT = 3977;
let proc;
before(async () => {
  proc = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT, ABANDON_MS: 300 } });
  await new Promise((r) => proc.stdout.once('data', r));
});
after(() => proc.kill());

async function client() {
  const ws = new WebSocket(`ws://localhost:${PORT}`);
  const inbox = [], waiters = [];
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    const i = waiters.findIndex((w) => w.test(m));
    if (i >= 0) waiters.splice(i, 1)[0].resolve(m);
    else inbox.push(m);
  });
  await new Promise((r) => ws.once('open', r));
  return {
    ws,
    send: (t, rest) => ws.send(JSON.stringify({ t, ...rest })),
    raw: (s) => ws.send(s),
    next: (match) => {
      const test = typeof match === 'string' ? (m) => m.t === match : match;
      const i = inbox.findIndex(test);
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        waiters.push({ test, resolve });
        setTimeout(() => reject(new Error('timed out waiting for ' + match)), 3000).unref();
      });
    },
  };
}

async function friends(tc = '5+0') {
  const a = await client(), b = await client();
  a.send('create', { tc, color: 'w', name: 'Ann' });
  const { code, token } = await a.next('waiting');
  b.send('join', { code: code.toLowerCase(), name: 'Bo' });
  await a.next('state');
  await b.next('state');
  return { a, b, code, token };
}
const afterMoves = (n) => (m) => m.t === 'state' && m.moves.length === n;
async function play(a, b, moves) {
  for (const [i, m] of moves.entries()) {
    (i % 2 ? b : a).send('move', { from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
    await Promise.all([a.next(afterMoves(i + 1)), b.next(afterMoves(i + 1))]).then((s) => (play.last = s[0]));
  }
  return play.last;
}

test('friend game to checkmate, then rematch swaps colours', async () => {
  const { a, b } = await friends();
  const s = await play(a, b, ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
  assert.deepEqual(s.result, { winner: 'b', reason: 'checkmate' });
  assert.ok(s.id);
  a.send('rematch');
  b.send('rematch');
  const again = await a.next(afterMoves(0));
  assert.equal(again.you, 'b');
  assert.notEqual(again.id, s.id, 'each game has its own id');
  assert.equal((await b.next(afterMoves(0))).you, 'w');
});

test('illegal and out-of-turn moves are rejected', async () => {
  const { a, b } = await friends();
  a.send('move', { from: 'e2', to: 'e5' });
  assert.equal((await a.next('state')).moves.length, 0);
  b.send('move', { from: 'e7', to: 'e5' });
  assert.equal((await a.next('state')).moves.length, 0);
});

test('matchmaking pairs only the same time control', async () => {
  const [a, b, c] = [await client(), await client(), await client()];
  a.send('queue', { tc: '3+2', name: 'A' });
  await a.next('queued');
  b.send('queue', { tc: '1+0', name: 'B' });
  await b.next('queued');
  c.send('queue', { tc: '3+2', name: 'C' });
  const [sa, sc] = [await a.next('state'), await c.next('state')];
  assert.equal(sa.code, sc.code);
  assert.notEqual(sa.you, sc.you);
  assert.equal(sa.clocks.w <= 180000, true);
});

test('draw by agreement, increment is added', async () => {
  const { a, b } = await friends('3+2');
  const s = await play(a, b, ['e2e4', 'e7e5']);
  assert.ok(s.clocks.w > 180000 && s.clocks.b > 180000);
  a.send('draw');
  await b.next((m) => m.drawFrom === 'w');
  b.send('draw');
  assert.equal((await a.next((m) => m.result)).result.reason, 'agreement');
});

test('reconnecting resumes the game; a wrong token does not', async () => {
  const { a, b, code, token } = await friends();
  await play(a, b, ['e2e4']);
  a.ws.close();
  await b.next((m) => m.t === 'state' && !m.players.w.online);
  const thief = await client();
  thief.send('resume', { code, token: 'nope' });
  await thief.next('gone');
  const again = await client();
  again.send('resume', { code, token });
  const s = await again.next('state');
  assert.equal(s.you, 'w');
  assert.deepEqual(s.moves, ['e4']);
});

test('abandoning an online game loses it', async () => {
  const [a, b] = [await client(), await client()];
  a.send('queue', { tc: '5+0' });
  await a.next('queued');
  b.send('queue', { tc: '5+0' });
  const s = await a.next('state');
  await b.next('state');
  const [w, k] = s.you === 'w' ? [a, b] : [b, a];
  await play(w, k, ['e2e4', 'e7e5']);
  k.ws.close();
  assert.deepEqual((await w.next((m) => m.result)).result, { winner: 'w', reason: 'abandonment' });
});

test('bad input does not crash the server; full rooms refuse a third player', async () => {
  const { a, code } = await friends();
  for (const s of ['nope', 'null', '[]', '{"t":"constructor"}', '{"t":"move"}', '{"t":"join"}', '{"t":"queue","tc":{}}']) a.raw(s);
  const c = await client();
  c.send('join', { code });
  assert.match((await c.next('error')).msg, /two players/);
});
