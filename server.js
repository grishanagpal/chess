import http from 'node:http';
import dgram from 'node:dgram';
import { readFile } from 'node:fs/promises';
import { randomInt, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Chess } from 'chess.js';
import { outcome, timeoutOutcome, parseTc, TIME_CONTROLS } from './public/rules.js';

const PORT = Number(process.env.PORT ?? 3000);
const ABANDON_MS = Number(process.env.ABANDON_MS ?? 60_000); // online games: time to reconnect
const EMPTY_ROOM_MS = 60 * 60_000; // delete a room once everyone has been gone this long

// ---------- Static files ----------
const file = (path, type) => ({ path: fileURLToPath(new URL(path, import.meta.url)), type });
const FILES = {
  '/': file('./public/index.html', 'text/html'),
  '/style.css': file('./public/style.css', 'text/css'),
  '/app.js': file('./public/app.js', 'text/javascript'),
  '/pieces.js': file('./public/pieces.js', 'text/javascript'),
  '/rules.js': file('./public/rules.js', 'text/javascript'),
  '/points.js': file('./public/points.js', 'text/javascript'),
  '/lessons.js': file('./public/lessons.js', 'text/javascript'),
  '/engine.js': file('./public/engine.js', 'text/javascript'),
  '/engine-worker.js': file('./public/engine-worker.js', 'text/javascript'),
  '/vendor/chess.js': file('./node_modules/chess.js/dist/esm/chess.js', 'text/javascript'),
};

const server = http.createServer(async (req, res) => {
  const entry = FILES[req.url.split('?')[0]];
  if (!entry) return res.writeHead(404).end('Not found');
  try {
    const body = await readFile(entry.path);
    res.writeHead(200, {
      'Content-Type': `${entry.type}; charset=utf-8`,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(body);
  } catch (err) {
    console.error(err);
    res.writeHead(500).end('Server error');
  }
});

// ---------- Rooms ----------
const rooms = new Map(); // code -> room
const queues = new Map(); // time control -> waiting sockets
const other = (c) => (c === 'w' ? 'b' : 'w');
const send = (ws, msg) => ws?.readyState === 1 && ws.send(JSON.stringify(msg));

function newCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code;
  do code = Array.from({ length: 6 }, () => chars[randomInt(chars.length)]).join('');
  while (rooms.has(code));
  return code;
}

function createRoom(kind, tc) {
  const room = { code: newCode(), kind, tc, players: {}, game: null, emptyTimer: null };
  rooms.set(room.code, room);
  return room;
}

function seat(room, color, ws, name) {
  room.players[color] = { name, token: randomUUID(), ws, left: false, abandonTimer: null };
  ws.room = room;
  ws.color = color;
}

function startGame(room) {
  const time = parseTc(room.tc);
  room.game = {
    id: randomUUID(),
    chess: new Chess(),
    clocks: time && { w: time.base, b: time.base },
    turnStart: Date.now(),
    flagTimer: null,
    result: null,
    drawFrom: null,
    rematchFrom: null,
  };
  armFlag(room);
  broadcast(room);
}

function liveClocks({ clocks, chess, turnStart, result }) {
  if (!clocks || result) return clocks;
  const turn = chess.turn();
  return { ...clocks, [turn]: Math.max(0, clocks[turn] - (Date.now() - turnStart)) };
}

function armFlag(room) {
  const g = room.game;
  clearTimeout(g.flagTimer);
  if (!g.clocks || g.result) return;
  const turn = g.chess.turn();
  g.flagTimer = setTimeout(() => {
    if (liveClocks(g)[turn] > 0) return armFlag(room); // timers may fire slightly early
    finish(room, timeoutOutcome(g.chess, turn));
  }, liveClocks(g)[turn] + 5);
}

function finish(room, result) {
  const g = room.game;
  g.clocks = liveClocks(g);
  g.result = result;
  g.drawFrom = null;
  clearTimeout(g.flagTimer);
  for (const p of Object.values(room.players)) clearTimeout(p.abandonTimer);
  broadcast(room);
}

function broadcast(room) {
  const g = room.game;
  const info = (p) => ({ name: p.name, online: !!p.ws, left: p.left });
  const { w, b } = room.players;
  const msg = {
    t: 'state', id: g.id, code: room.code, kind: room.kind, tc: room.tc,
    players: { w: info(w), b: info(b) },
    moves: g.chess.history(), clocks: liveClocks(g),
    result: g.result, drawFrom: g.drawFrom, rematchFrom: g.rematchFrom,
  };
  for (const color of ['w', 'b']) {
    const p = room.players[color];
    send(p.ws, { ...msg, you: color, token: p.token });
  }
}

function deleteRoom(room) {
  clearTimeout(room.emptyTimer);
  clearTimeout(room.game?.flagTimer);
  for (const p of Object.values(room.players)) clearTimeout(p.abandonTimer);
  rooms.delete(room.code);
}

/** Socket is gone, but the player may come back. */
function disconnect(ws) {
  dequeue(ws);
  const { room, color } = ws;
  ws.room = null;
  if (!room) return;
  const player = room.players[color];
  player.ws = null;
  if (Object.values(room.players).every((p) => !p.ws)) {
    clearTimeout(room.emptyTimer);
    room.emptyTimer = setTimeout(() => deleteRoom(room), EMPTY_ROOM_MS);
  }
  if (!room.game) return;
  if (room.kind === 'online' && !room.game.result) {
    player.abandonTimer = setTimeout(() => forfeit(room, color, 'abandonment'), ABANDON_MS);
  }
  broadcast(room);
}

function forfeit(room, color, reason) {
  if (room.game.result) return;
  const started = room.game.chess.history().length >= 2;
  finish(room, started ? { winner: other(color), reason } : { winner: null, reason: 'aborted' });
}

/** Player deliberately walks away. */
function leave(ws) {
  dequeue(ws);
  const { room, color } = ws;
  ws.room = null;
  if (!room) return;
  const player = room.players[color];
  player.ws = null;
  player.left = true;
  if (!room.game || Object.values(room.players).every((p) => p.left)) return deleteRoom(room);
  if (room.game.result) broadcast(room);
  else forfeit(room, color, 'resignation');
}

function dequeue(ws) {
  for (const [tc, list] of queues) queues.set(tc, list.filter((s) => s !== ws));
}

// ---------- Messages ----------
const cleanName = (n) => (typeof n === 'string' && n.replace(/\s+/g, ' ').trim().slice(0, 20)) || 'Guest';
const validTc = (tc) => TIME_CONTROLS.includes(tc);

const handlers = {
  create(ws, m) {
    if (!validTc(m.tc)) return;
    leave(ws);
    const room = createRoom('friend', m.tc);
    const color = m.color === 'w' || m.color === 'b' ? m.color : 'wb'[randomInt(2)];
    seat(room, color, ws, cleanName(m.name));
    send(ws, { t: 'waiting', code: room.code, token: room.players[color].token, tc: room.tc });
  },

  join(ws, m) {
    const room = rooms.get(String(m.code).toUpperCase());
    if (!room || room === ws.room) return send(ws, { t: 'error', msg: 'That game doesn’t exist or has ended. Check the code.' });
    if (room.game) return send(ws, { t: 'error', msg: 'That game already has two players.' });
    leave(ws);
    seat(room, room.players.w ? 'b' : 'w', ws, cleanName(m.name));
    startGame(room);
  },

  queue(ws, m) {
    if (!validTc(m.tc) || m.tc === 'none') return;
    leave(ws);
    ws.name = cleanName(m.name);
    const list = queues.get(m.tc) ?? [];
    const opponent = list.shift();
    if (!opponent) {
      queues.set(m.tc, [ws]);
      return send(ws, { t: 'queued', tc: m.tc });
    }
    queues.set(m.tc, list);
    const room = createRoom('online', m.tc);
    const color = 'wb'[randomInt(2)];
    seat(room, color, ws, ws.name);
    seat(room, other(color), opponent, opponent.name);
    startGame(room);
  },

  resume(ws, m) {
    const room = rooms.get(m.code);
    const color = room && ['w', 'b'].find((c) => room.players[c] && !room.players[c].left && room.players[c].token === m.token);
    if (!color) return send(ws, { t: 'gone' });
    const player = room.players[color];
    if (player.ws && player.ws !== ws) {
      player.ws.room = null;
      send(player.ws, { t: 'replaced' });
    }
    clearTimeout(player.abandonTimer);
    clearTimeout(room.emptyTimer);
    player.ws = ws;
    ws.room = room;
    ws.color = color;
    if (room.game) broadcast(room);
    else send(ws, { t: 'waiting', code: room.code, token: player.token, tc: room.tc });
  },

  leave,

  move(ws, m) {
    const { room, color } = ws;
    const g = room?.game;
    if (!g) return;
    if (g.result || g.chess.turn() !== color) return broadcast(room);
    const clocks = liveClocks(g);
    if (clocks && clocks[color] <= 0) return finish(room, timeoutOutcome(g.chess, color));
    try {
      g.chess.move({ from: m.from, to: m.to, promotion: m.promotion });
    } catch {
      return broadcast(room); // illegal: send the true position back
    }
    if (clocks) {
      clocks[color] += parseTc(room.tc).inc;
      g.clocks = clocks;
    }
    g.turnStart = Date.now();
    if (g.drawFrom !== color) g.drawFrom = null; // moving declines the opponent's offer
    const result = outcome(g.chess);
    if (result) return finish(room, result);
    armFlag(room);
    broadcast(room);
  },

  resign(ws) {
    if (ws.room?.game) forfeit(ws.room, ws.color, 'resignation');
  },

  draw(ws) {
    const g = ws.room?.game;
    if (!g || g.result) return;
    if (g.drawFrom === other(ws.color)) return finish(ws.room, { winner: null, reason: 'agreement' });
    g.drawFrom = ws.color;
    broadcast(ws.room);
  },

  declineDraw(ws) {
    const g = ws.room?.game;
    if (!g || g.drawFrom !== other(ws.color)) return;
    g.drawFrom = null;
    broadcast(ws.room);
  },

  rematch(ws) {
    const { room, color } = ws;
    const g = room?.game;
    if (!g?.result || room.players[other(color)].left) return;
    if (g.rematchFrom !== other(color)) {
      g.rematchFrom = color;
      return broadcast(room);
    }
    const { w, b } = room.players;
    room.players = { w: b, b: w };
    for (const c of ['w', 'b']) if (room.players[c].ws) room.players[c].ws.color = c;
    startGame(room);
  },
};

const wss = new WebSocketServer({ server, maxPayload: 1024 });

wss.on('connection', (ws, req) => {
  ws.alive = true;
  ws.room = null;
  ws.on('pong', () => (ws.alive = true));
  ws.on('error', () => {}); // 'close' always follows
  ws.on('close', () => disconnect(ws));
  ws.on('message', (data) => {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m && typeof m === 'object' && Object.hasOwn(handlers, m.t)) handlers[m.t](ws, m);
  });
  // An invite link to "localhost" is useless on another device, so when the
  // page is opened locally, tell it this machine's address on the network.
  const local = /^(localhost|127\.0\.0\.1)(:|$)/.test(req.headers.host ?? '');
  send(ws, { t: 'hello', online: wss.clients.size, lan: local ? lanUrl() : null });
});

// The address of the adapter that carries real traffic, not a VM's virtual one.
// Connecting a UDP socket only picks a route; nothing is sent.
let lanAddress = null;
function findLanAddress() {
  const socket = dgram.createSocket('udp4');
  socket.on('error', () => { lanAddress = null; socket.close(); });
  socket.connect(53, '192.0.2.1', () => {
    lanAddress = socket.address().address;
    socket.close();
  });
}
findLanAddress();
setInterval(findLanAddress, 60_000); // the network may change while running

const lanUrl = () => lanAddress && `http://${lanAddress}:${server.address().port}`;

// Drop dead connections, and keep the player count fresh.
let lastCount = 0;
let ticks = 0;
setInterval(() => {
  if (++ticks % 4 === 0) {
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive = false;
      ws.ping();
    }
  }
  if (wss.clients.size === lastCount) return;
  lastCount = wss.clients.size;
  for (const ws of wss.clients) send(ws, { t: 'online', online: lastCount });
}, 4000);

server.listen(PORT, () => {
  console.log(`Chess is running at http://localhost:${server.address().port}`);
  setTimeout(() => lanUrl() && console.log(`On the same Wi-Fi: ${lanUrl()}`), 200);
});
