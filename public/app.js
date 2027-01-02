import { Chess, DEFAULT_POSITION } from 'chess.js';
import { pieceSvg } from './pieces.js';
import { outcome, timeoutOutcome, parseTc, TIME_CONTROLS } from './rules.js';

const $ = (id) => document.getElementById(id);
const other = (c) => (c === 'w' ? 'b' : 'w');
const COLOR = { w: 'White', b: 'Black' };
const PIECE = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const store = {
  get: (s, k) => { try { return s.getItem(k); } catch { return null; } },
  set: (s, k, v) => { try { v == null ? s.removeItem(k) : s.setItem(k, v); } catch { /* storage blocked */ } },
};

// ---------- State ----------
let screen = 'home'; // home | wait | play
let game = null; // { mode: 'demo' | 'local' | 'net', chess, tc, clocks, clockAt, result, players, ... }
let bottom = 'w'; // colour at the bottom of the board
let viewPly = null; // null = follow the live position
let selected = null;
let overDismissed = false;

const freshGame = (mode, extra) => ({ mode, chess: new Chess(), tc: 'none', clocks: null, clockAt: 0, result: null, ...extra });
const history = () => game.chess.history({ verbose: true });
const canMove = () => {
  if (game.mode === 'demo' || game.result || viewPly !== null) return false;
  return game.mode === 'local' || (game.you === game.chess.turn() && ws?.readyState === 1);
};

// ---------- Board ----------
const board = $('board');
const squares = {};
let pieces = []; // { sq, key, el }
let focusSq = 'e2';

for (let i = 0; i < 64; i++) {
  const file = i % 8, rank = 8 - Math.floor(i / 8);
  const el = document.createElement('div');
  el.dataset.sq = 'abcdefgh'[file] + rank;
  el.className = 'sq' + ((file + rank) % 2 ? ' dk' : '');
  el.setAttribute('role', 'button');
  board.append(el);
  squares[el.dataset.sq] = el;
}

function cell(sq) {
  const f = 'abcdefgh'.indexOf(sq[0]), r = 8 - Number(sq[1]);
  return bottom === 'w' ? [f, r] : [7 - f, 7 - r];
}
const squareAt = (c, r) => (bottom === 'w' ? 'abcdefgh'[c] + (8 - r) : 'abcdefgh'[7 - c] + (r + 1));
const place = (p) => { const [c, r] = cell(p.sq); p.el.style.transform = `translate(${c * 100}%, ${r * 100}%)`; };

function layoutSquares() {
  for (const [sq, el] of Object.entries(squares)) {
    const [c, r] = cell(sq);
    el.style.left = c * 12.5 + '%';
    el.style.top = r * 12.5 + '%';
    el.innerHTML = (r === 7 ? `<small class="f">${sq[0]}</small>` : '') + (c === 0 ? `<small class="r">${sq[1]}</small>` : '');
  }
}

/** Keep pieces that didn't move, slide those that did, add or remove the rest. */
function renderPieces(position) {
  const want = position.board().flat().filter(Boolean).map((p) => ({ sq: p.square, key: p.color + p.type }));
  const old = [...pieces];
  const take = (test) => { const i = old.findIndex(test); return i < 0 ? null : old.splice(i, 1)[0]; };
  for (const w of want) w.el = take((p) => p.sq === w.sq && p.key === w.key)?.el;
  for (const w of want) w.el ??= take((p) => p.key === w.key)?.el;
  for (const p of old) p.el.remove();
  for (const w of want) {
    if (!w.el) {
      w.el = document.createElement('div');
      w.el.className = 'piece';
      w.el.innerHTML = pieceSvg(w.key[0], w.key[1]);
      board.append(w.el);
    }
    place(w);
  }
  pieces = want;
}

function renderBoard() {
  const hist = history();
  const ply = viewPly ?? hist.length;
  const last = hist[ply - 1];
  const position = ply === hist.length ? game.chess : new Chess(last ? last.after : DEFAULT_POSITION);
  layoutSquares();
  renderPieces(position);
  const targets = selected ? game.chess.moves({ square: selected, verbose: true }).map((m) => m.to) : [];
  const checked = position.inCheck() ? position.findPiece({ type: 'k', color: position.turn() })[0] : null;
  for (const [sq, el] of Object.entries(squares)) {
    const p = position.get(sq);
    el.classList.toggle('last', !!last && (sq === last.from || sq === last.to));
    el.classList.toggle('sel', sq === selected);
    el.classList.toggle('check', sq === checked);
    el.classList.toggle('to', targets.includes(sq));
    el.classList.toggle('cap', !!p);
    el.tabIndex = game.mode !== 'demo' && sq === focusSq ? 0 : -1;
    el.setAttribute('aria-label', sq + (p ? `, ${COLOR[p.color].toLowerCase()} ${PIECE[p.type]}` : '') + (targets.includes(sq) ? ', legal move' : ''));
  }
  board.classList.toggle('can', canMove());
}

// ---------- Making moves ----------
const isOwn = (sq) => { const p = game.chess.get(sq); return !!p && p.color === game.chess.turn(); };

function tryMove(from, to) {
  const options = game.chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
  if (!options.length) return false;
  if (options[0].promotion) askPromotion(from, to);
  else commitMove(from, to);
  return true;
}

function commitMove(from, to, promotion) {
  selected = null;
  $('promo').hidden = true;
  if (!canMove()) return render();
  const mover = game.chess.turn();
  if (game.clocks) {
    const now = currentClocks();
    now[mover] += parseTc(game.tc).inc;
    game.clocks = now;
    game.clockAt = performance.now();
  }
  const move = game.chess.move({ from, to, promotion });
  if (game.mode === 'local') {
    game.result = outcome(game.chess);
    if ($('autoFlip').checked && !game.result) bottom = game.chess.turn();
  } else {
    send({ t: 'move', from, to, promotion });
  }
  playMoveSound(move);
  render();
}

function askPromotion(from, to) {
  const color = game.chess.turn();
  $('promo').replaceChildren(...['q', 'r', 'b', 'n'].map((type) => {
    const btn = document.createElement('button');
    btn.innerHTML = pieceSvg(color, type);
    btn.setAttribute('aria-label', PIECE[type]);
    btn.onclick = () => commitMove(from, to, type);
    return btn;
  }));
  $('promo').hidden = false;
  $('promo').firstChild.focus();
}

function choose(sq) {
  if (!canMove()) return;
  if (selected && selected !== sq && tryMove(selected, sq)) return;
  selected = selected !== sq && isOwn(sq) ? sq : null;
  renderBoard();
}

let drag = null;
const hoverOff = () => document.querySelector('.sq.hover')?.classList.remove('hover');

board.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !e.isPrimary || !canMove()) return;
  if (!$('promo').hidden) { $('promo').hidden = true; selected = null; return renderBoard(); }
  const sq = e.target.closest('.sq')?.dataset.sq;
  if (!sq) return;
  focusSq = sq;
  if (!isOwn(sq)) return choose(sq);
  drag = { from: sq, wasSelected: selected === sq, x: e.clientX, y: e.clientY, moved: false };
  selected = sq;
  board.setPointerCapture(e.pointerId);
  renderBoard();
});

board.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
  drag.moved = true;
  const el = pieces.find((p) => p.sq === drag.from)?.el;
  if (!el) return;
  const box = board.getBoundingClientRect(), size = box.width / 8;
  el.classList.add('drag');
  el.style.transform = `translate(${e.clientX - box.left - size / 2}px, ${e.clientY - box.top - size / 2}px)`;
  hoverOff();
  squares[pointSquare(e)]?.classList.add('hover');
});

function pointSquare(e) {
  const box = board.getBoundingClientRect();
  const c = Math.floor(((e.clientX - box.left) / box.width) * 8), r = Math.floor(((e.clientY - box.top) / box.height) * 8);
  return c >= 0 && c < 8 && r >= 0 && r < 8 ? squareAt(c, r) : null;
}

function endDrag(e) {
  if (!drag) return;
  const d = drag;
  drag = null;
  hoverOff();
  const el = board.querySelector('.piece.drag');
  if (d.moved) {
    const to = e.type === 'pointerup' ? pointSquare(e) : null;
    if (!(canMove() && to && to !== d.from && tryMove(d.from, to))) renderBoard();
    if (el) { void el.offsetWidth; el.classList.remove('drag'); }
  } else if (d.wasSelected) {
    selected = null;
    renderBoard();
  }
}
board.addEventListener('pointerup', endDrag);
board.addEventListener('pointercancel', endDrag);

board.addEventListener('keydown', (e) => {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (step) {
    const [c, r] = cell(focusSq);
    focusSq = squareAt(Math.min(7, Math.max(0, c + step[0])), Math.min(7, Math.max(0, r + step[1])));
    renderBoard();
    squares[focusSq].focus();
  } else if (e.key === 'Enter' || e.key === ' ') choose(focusSq);
  else return;
  e.preventDefault();
  e.stopPropagation();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { $('promo').hidden = true; selected = null; if (screen === 'play') renderBoard(); }
  if (screen !== 'play' || e.target.matches('input')) return;
  if (e.key === 'ArrowLeft') browse(-1);
  if (e.key === 'ArrowRight') browse(1);
});

function goTo(ply) {
  const total = game.chess.history().length;
  viewPly = ply >= total ? null : Math.max(0, ply);
  selected = null;
  $('promo').hidden = true;
  render();
}
const browse = (step) => goTo((viewPly ?? game.chess.history().length) + step);

// ---------- Clocks ----------
function currentClocks() {
  if (!game.clocks) return null;
  const c = { ...game.clocks };
  if (!game.result) {
    const turn = game.chess.turn();
    c[turn] = Math.max(0, c[turn] - (performance.now() - game.clockAt));
  }
  return c;
}

function formatTime(ms) {
  if (ms < 10000) return `0:0${(Math.floor(ms / 100) / 10).toFixed(1)}`;
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function renderClocks() {
  const clocks = currentClocks();
  for (const [id, color] of [['top', other(bottom)], ['bottom', bottom]]) {
    const el = $(id).querySelector('.clock');
    el.textContent = clocks ? formatTime(clocks[color]) : '';
    el.classList.toggle('run', !!clocks && !game.result && game.chess.turn() === color);
    el.classList.toggle('low', !!clocks && clocks[color] < 20000);
  }
  if (game.mode === 'local' && clocks && !game.result && clocks[game.chess.turn()] <= 0) {
    game.clocks = clocks;
    game.result = timeoutOutcome(game.chess, game.chess.turn());
    playEndSound();
    render();
  }
}
setInterval(() => { if (screen === 'play') renderClocks(); }, 100);

// ---------- Panel ----------
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const START = { p: 8, n: 2, b: 2, r: 2, q: 1 };

function renderStrips() {
  const count = { w: {}, b: {} };
  let balance = 0;
  for (const p of game.chess.board().flat()) {
    if (!p || p.type === 'k') continue;
    count[p.color][p.type] = (count[p.color][p.type] ?? 0) + 1;
    balance += p.color === 'w' ? VALUE[p.type] : -VALUE[p.type];
  }
  for (const [id, color] of [['top', other(bottom)], ['bottom', bottom]]) {
    const strip = $(id), player = game.players[color];
    strip.querySelector('.face').innerHTML = pieceSvg(color, 'k');
    strip.querySelector('.name').textContent = player.name;
    strip.querySelector('.dot').classList.toggle('off', !player.online);
    const foe = other(color), lead = color === 'w' ? balance : -balance;
    strip.querySelector('.caps').innerHTML =
      ['p', 'n', 'b', 'r', 'q'].map((t) => pieceSvg(foe, t).repeat(Math.max(0, START[t] - (count[foe][t] ?? 0)))).join('') +
      (lead > 0 ? `<i>+${lead}</i>` : '');
  }
}

function resultText() {
  const { winner, reason } = game.result;
  if (reason === 'aborted') return ['Game aborted', 'It ended before both sides had moved.'];
  if (!winner) return ['Draw', `By ${reason}.`];
  const title = game.mode === 'net' ? (winner === game.you ? 'You won!' : 'You lost') : `${COLOR[winner]} wins`;
  return [title, `${COLOR[winner]} won by ${reason}.`];
}

function statusText() {
  if (game.result) return resultText().join('. ').replace('!.', '!');
  if (viewPly !== null) return 'Viewing an earlier move';
  const turn = game.chess.turn(), check = game.chess.inCheck() ? ' – check!' : '';
  if (game.mode === 'local') return `${COLOR[turn]} to move${check}`;
  if (ws?.readyState !== 1) return 'Connection lost. Reconnecting…';
  if (!game.players[other(game.you)].online) return 'Opponent disconnected. Waiting…';
  if (game.drawFrom === game.you) return 'Draw offered';
  return (turn === game.you ? 'Your move' : 'Opponent’s move') + check;
}

function renderMoves() {
  const sans = game.chess.history(), current = viewPly ?? sans.length, list = $('moves');
  const button = (ply) => {
    const b = document.createElement('button');
    b.textContent = sans[ply - 1];
    if (ply === current) b.setAttribute('aria-current', 'true');
    b.onclick = () => goTo(ply);
    return b;
  };
  list.replaceChildren();
  for (let i = 0; i < sans.length; i += 2) {
    const li = document.createElement('li'), n = document.createElement('span');
    n.textContent = i / 2 + 1 + '.';
    li.append(n, button(i + 1));
    if (i + 1 < sans.length) li.append(button(i + 2));
    list.append(li);
  }
  const cur = list.querySelector('[aria-current]');
  if (cur) list.scrollTop = cur.parentElement.offsetTop - list.offsetTop - list.clientHeight / 2;
  $('first').disabled = $('prev').disabled = current === 0;
  $('next').disabled = $('last').disabled = viewPly === null;
}

function render() {
  document.body.dataset.screen = screen;
  for (const id of ['home', 'wait', 'play']) $(id).hidden = screen !== id;
  if (!drag?.moved) renderBoard();
  if (screen !== 'play') { $('over').hidden = true; return; }
  const local = game.mode === 'local', over = !!game.result;
  renderStrips();
  renderClocks();
  renderMoves();
  $('status').textContent = statusText();
  $('autoFlipWrap').hidden = $('undo').hidden = !local;
  $('undo').disabled = over || !game.chess.history().length;
  $('draw').hidden = local;
  $('draw').disabled = over || game.drawFrom === game.you;
  $('resign').disabled = over;
  $('drawOffer').hidden = local || over || game.drawFrom !== other(game.you);

  $('over').hidden = !over || overDismissed;
  if (over) {
    [$('overTitle').textContent, $('overReason').textContent] = resultText();
    const { winner } = game.result;
    $('overArt').innerHTML = winner ? pieceSvg(winner, 'k') : pieceSvg('w', 'k') + pieceSvg('b', 'k');
    const btn = $('rematch'), foe = !local && game.players[other(game.you)];
    btn.disabled = !local && (foe.left || game.rematchFrom === game.you);
    btn.textContent = local ? 'Play again'
      : foe.left ? 'Opponent left'
      : game.rematchFrom === game.you ? 'Waiting for opponent…'
      : game.rematchFrom ? 'Accept rematch' : 'Rematch';
  }
}

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), 4500);
}

// ---------- Sound ----------
let soundOn = store.get(localStorage, 'sound') !== 'off';
let audio;
function tone(freq, at = 0, length = 0.09, volume = 0.25, type = 'triangle') {
  if (!soundOn) return;
  audio ??= new AudioContext();
  if (audio.state === 'suspended') audio.resume();
  const t = audio.currentTime + at, osc = audio.createOscillator(), gain = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  osc.frequency.exponentialRampToValueAtTime(freq * 0.6, t + length);
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + length);
  osc.connect(gain).connect(audio.destination);
  osc.start(t);
  osc.stop(t + length);
}
function playEndSound() { [392, 523, 659].forEach((f, i) => tone(f, i * 0.13, 0.35, 0.18, 'sine')); }
function playMoveSound(move) {
  if (game.result) return playEndSound();
  tone(move.captured ? 210 : 320);
  if (move.captured) tone(140, 0.05);
  if (game.chess.inCheck()) tone(740, 0.08, 0.18, 0.15, 'sine');
}
const renderSound = () => $('sound').setAttribute('aria-pressed', soundOn);
$('sound').onclick = () => { soundOn = !soundOn; store.set(localStorage, 'sound', soundOn ? 'on' : 'off'); renderSound(); tone(320); };

// ---------- Board style ----------
const STYLES = { walnut: 'Walnut', sea: 'Sea glass', slate: 'Slate', cherry: 'Cherry' };
function setBoardStyle(style) {
  document.documentElement.dataset.board = style;
  $('boardStyle').title = `Board style: ${STYLES[style]}`;
  $('boardStyle').setAttribute('aria-label', `Board style: ${STYLES[style]}. Change`);
}
$('boardStyle').onclick = () => {
  const keys = Object.keys(STYLES);
  const next = keys[(keys.indexOf(document.documentElement.dataset.board) + 1) % keys.length];
  store.set(localStorage, 'board', next);
  setBoardStyle(next);
  toast(`${STYLES[next]} board`);
};
const savedStyle = store.get(localStorage, 'board');
setBoardStyle(Object.hasOwn(STYLES, savedStyle ?? '') ? savedStyle : 'walnut');

// ---------- Network ----------
let ws, retry = 0, replaced = false;
let intent = null; // request to repeat if the connection drops before it is answered
let lanOrigin = null;
// Kept per tab, so a reload rejoins the game.
let session = JSON.parse(store.get(sessionStorage, 'session') ?? 'null');
const setSession = (s) => { session = s; store.set(sessionStorage, 'session', s && JSON.stringify(s)); };

const send = (msg) => { if (ws?.readyState === 1) ws.send(JSON.stringify(msg)); };
const request = (msg) => {
  intent = msg;
  if (ws?.readyState === 1) send(msg);
  else toast('Connecting to the server…');
};

function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
  ws.onopen = () => {
    retry = 0;
    if (session) send({ t: 'resume', ...session });
    else if (intent) send(intent);
  };
  ws.onmessage = (e) => { const m = JSON.parse(e.data); incoming[m.t]?.(m); };
  ws.onclose = () => {
    $('online').textContent = 'Offline';
    if (replaced) return;
    if (screen === 'play' && game.mode === 'net') { selected = null; render(); }
    setTimeout(connect, Math.min(500 * 2 ** retry++, 8000));
  };
}

const showOnline = (m) => ($('online').textContent = m.online === 1 ? 'Only you online' : `${m.online} online`);
const incoming = {
  hello(m) { lanOrigin = m.lan; showOnline(m); },
  online: showOnline,
  queued(m) { showWait('Finding an opponent', `Looking for someone who wants a ${m.tc} game. Keep this tab open.`); },
  waiting(m) {
    intent = null;
    setSession({ code: m.code, token: m.token });
    showWait('Invite your friend', 'Send them the link or read out the code. The game starts when they join.', m.code);
  },
  state(m) {
    intent = null;
    setSession({ code: m.code, token: m.token });
    const same = screen === 'play' && game.mode === 'net' && game.code === m.code && game.you === m.you && m.moves.length >= game.chess.history().length;
    const before = same ? game.chess.history().length : 0, hadResult = same && !!game.result;
    const chess = new Chess();
    for (const san of m.moves) chess.move(san);
    game = { ...m, mode: 'net', chess, clockAt: performance.now() };
    if (!same) { bottom = m.you; viewPly = null; overDismissed = false; if (!m.moves.length) tone(440, 0, 0.2); }
    if (m.moves.length !== before || (selected && !isOwn(selected))) { selected = null; $('promo').hidden = true; }
    if (same && m.moves.length > before) { viewPly = null; playMoveSound(history().at(-1)); }
    else if (game.result && !hadResult && same) playEndSound();
    if (game.result && !hadResult) viewPly = null;
    screen = 'play';
    stopDemo();
    render();
  },
  error(m) { intent = null; toast(m.msg); if (screen === 'wait') goHome(); },
  gone() { setSession(null); goHome(); toast('That game is no longer available.'); },
  replaced() { replaced = true; setSession(null); ws.close(); goHome(); toast('Your game is open in another tab. Reload to use this one.'); },
};

function showWait(title, text, code) {
  screen = 'wait';
  $('waitTitle').textContent = title;
  $('waitText').textContent = text;
  $('share').hidden = !code;
  if (code) {
    $('shareCode').textContent = code;
    $('shareLink').value = `${lanOrigin ?? location.origin}/?room=${code}`;
  }
  render();
}

// ---------- Home ----------
let demoTimer;
// Morphy's "Opera Game", Paris 1858, plays behind the menu.
const OPERA = 'e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#'.split(' ');
const stopDemo = () => clearInterval(demoTimer);
function startDemo() {
  stopDemo();
  game = freshGame('demo');
  bottom = 'w';
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { OPERA.forEach((m) => game.chess.move(m)); return; }
  let i = 0;
  demoTimer = setInterval(() => {
    if (i < OPERA.length) game.chess.move(OPERA[i]);
    else if (i > OPERA.length + 2) { game.chess = new Chess(); i = -1; }
    i++;
    renderBoard();
  }, 1500);
}

function goHome() {
  screen = 'home';
  viewPly = selected = null;
  $('promo').hidden = true;
  if (game?.mode !== 'demo') startDemo();
  render();
}

function leaveGame() {
  if (game.mode === 'net' || screen === 'wait') send({ t: 'leave' });
  intent = null;
  setSession(null);
  goHome();
}

function startLocal(tc) {
  stopDemo();
  const time = parseTc(tc);
  game = freshGame('local', {
    tc, clocks: time && { w: time.base, b: time.base }, clockAt: performance.now(),
    players: { w: { name: 'White', online: true }, b: { name: 'Black', online: true } },
  });
  bottom = 'w';
  viewPly = selected = null;
  overDismissed = false;
  screen = 'play';
  render();
}

function chips(id, options, initial) {
  $(id).innerHTML = options.map(([v, label]) =>
    `<label><input type="radio" name="${id}" value="${v}" ${v === initial ? 'checked' : ''}><span>${label}</span></label>`).join('');
  return () => $(id).querySelector(':checked').value;
}
const SPEED = { '1+0': 'Bullet', '3+2': 'Blitz', '5+0': 'Blitz', '10+0': 'Rapid', '15+10': 'Rapid', none: 'Take your time' };
const tcOptions = TIME_CONTROLS.map((tc) => [tc, `${tc === 'none' ? 'No clock' : tc.replace(/\+0$/, ' min').replace('+', ' + ')}<small>${SPEED[tc]}</small>`]);
const onlineTc = chips('tcOnline', tcOptions.filter(([v]) => v !== 'none'), '10+0');
const friendTc = chips('tcFriend', tcOptions, '10+0');
const friendColor = chips('colors', [['random', 'Random'], ['w', 'White'], ['b', 'Black']], 'random');

$('name').value = store.get(localStorage, 'name') ?? '';
$('name').oninput = () => store.set(localStorage, 'name', $('name').value);
const name = () => $('name').value;

function pickTab(friend) {
  $('tabOnline').setAttribute('aria-selected', !friend);
  $('tabFriend').setAttribute('aria-selected', friend);
  $('paneOnline').hidden = friend;
  $('paneFriend').hidden = !friend;
}
$('tabOnline').onclick = () => pickTab(false);
$('tabFriend').onclick = () => pickTab(true);

$('findGame').onclick = () => request({ t: 'queue', tc: onlineTc(), name: name() });
$('createGame').onclick = () => request({ t: 'create', tc: friendTc(), color: friendColor(), name: name() });
$('localGame').onclick = () => startLocal(friendTc());
$('joinForm').onsubmit = (e) => {
  e.preventDefault();
  const code = $('code').value.trim().toUpperCase();
  if (code.length !== 6) return toast('Codes have 6 characters.');
  request({ t: 'join', code, name: name() });
};

const invited = new URLSearchParams(location.search).get('room')?.toUpperCase();
const showInvite = (on) => { $('invite').hidden = !on; $('menu').hidden = on; };
if (invited) {
  window.history.replaceState(null, '', '/');
  if (session && session.code !== invited) setSession(null);
  showInvite(true);
}
$('acceptInvite').onclick = () => { request({ t: 'join', code: invited, name: name() }); showInvite(false); };
$('dismissInvite').onclick = () => showInvite(false);

$('cancel').onclick = leaveGame;
$('copy').onclick = async () => {
  const input = $('shareLink');
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(input.value);
    else { input.select(); if (!document.execCommand('copy')) throw new Error(); } // plain http on a LAN
    toast('Link copied');
  } catch { input.select(); toast('Press Ctrl+C to copy the selected link.'); }
};

// ---------- Game buttons ----------
/** First press asks, second press within 3 seconds acts. */
function confirmPress(btn, needed, question, act) {
  const label = btn.textContent;
  let timer;
  const reset = () => { clearTimeout(timer); btn.textContent = label; btn.classList.remove('armed'); };
  btn.onclick = () => {
    if (!needed() || btn.classList.contains('armed')) { reset(); return act(); }
    btn.textContent = question;
    btn.classList.add('armed');
    timer = setTimeout(reset, 3000);
  };
}
confirmPress($('resign'), () => true, 'Sure?', () => {
  if (game.mode === 'net') return send({ t: 'resign' });
  game.clocks = currentClocks();
  game.result = { winner: other(game.chess.turn()), reason: 'resignation' };
  playEndSound();
  render();
});
confirmPress($('leave'), () => !game.result, 'Leave and end this game?', leaveGame);
$('newGame').onclick = leaveGame;
$('review').onclick = () => { overDismissed = true; render(); };
$('rematch').onclick = () => {
  if (game.mode === 'net') send({ t: 'rematch' });
  else startLocal(game.tc);
};
$('draw').onclick = () => send({ t: 'draw' });
$('acceptDraw').onclick = () => send({ t: 'draw' });
$('declineDraw').onclick = () => send({ t: 'declineDraw' });
$('flip').onclick = () => { bottom = other(bottom); render(); };
$('undo').onclick = () => {
  if (game.clocks) { game.clocks = currentClocks(); game.clockAt = performance.now(); }
  game.chess.undo();
  if ($('autoFlip').checked) bottom = game.chess.turn();
  goTo(Infinity);
};
$('first').onclick = () => goTo(0);
$('prev').onclick = () => browse(-1);
$('next').onclick = () => browse(1);
$('last').onclick = () => goTo(Infinity);

window.addEventListener('beforeunload', (e) => {
  if (screen === 'play' && game.mode === 'local' && !game.result && game.chess.history().length) e.preventDefault();
});

$('logo').innerHTML = pieceSvg('w', 'r');
$('artOnline').innerHTML = $('waitArt').innerHTML = pieceSvg('b', 'n') + pieceSvg('w', 'n');
$('artFriend').innerHTML = pieceSvg('w', 'p') + pieceSvg('b', 'p');
renderSound();
goHome();
connect();
