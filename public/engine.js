// A small chess engine: alpha-beta search with quiescence, on a 0x88 board.
// Squares are rank * 16 + file with a8 = 0 and h1 = 119; (sq & 136) means off the board.
// White pieces are positive and black negative: 1 pawn, 2 knight, 3 bishop, 4 rook, 5 queen, 6 king.

const LETTERS = ' pnbrqk';
const KNIGHT = [-33, -31, -18, -14, 14, 18, 31, 33];
const DIAGONAL = [-17, -15, 15, 17];
const STRAIGHT = [-16, -1, 1, 16];
const ALL = [...DIAGONAL, ...STRAIGHT];
const STEPS = [[], [], KNIGHT, DIAGONAL, STRAIGHT, ALL, ALL];
const EP = 1, CASTLE = 2, DOUBLE = 4; // move flags
const RIGHTS = { K: 1, Q: 2, k: 4, q: 8 };
const LOSES_RIGHTS = new Uint8Array(128); // castling rights lost when a square is touched
LOSES_RIGHTS[116] = 3; LOSES_RIGHTS[119] = 1; LOSES_RIGHTS[112] = 2;
LOSES_RIGHTS[4] = 12; LOSES_RIGHTS[7] = 4; LOSES_RIGHTS[0] = 8;

const from = (m) => m & 127, to = (m) => (m >> 7) & 127, promo = (m) => (m >> 14) & 7, flags = (m) => m >> 17;
const squareName = (s) => 'abcdefgh'[s & 7] + (8 - (s >> 4));
const squareIndex = (n) => (8 - Number(n[1])) * 16 + 'abcdefgh'.indexOf(n[0]);

// ---------- Evaluation tables (white's view, a8 first) ----------
const VALUE = [0, 100, 320, 330, 500, 900, 0];
const TABLES = [[],
  [0,0,0,0,0,0,0,0, 50,50,50,50,50,50,50,50, 10,10,20,30,30,20,10,10, 5,5,10,25,25,10,5,5, 0,0,0,20,20,0,0,0, 5,-5,-10,0,0,-10,-5,5, 5,10,10,-20,-20,10,10,5, 0,0,0,0,0,0,0,0],
  [-50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,0,0,0,-20,-40, -30,0,10,15,15,10,0,-30, -30,5,15,20,20,15,5,-30, -30,0,15,20,20,15,0,-30, -30,5,10,15,15,10,5,-30, -40,-20,0,5,5,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50],
  [-20,-10,-10,-10,-10,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,10,10,5,0,-10, -10,5,5,10,10,5,5,-10, -10,0,10,10,10,10,0,-10, -10,10,10,10,10,10,10,-10, -10,5,0,0,0,0,5,-10, -20,-10,-10,-10,-10,-10,-10,-20],
  [0,0,0,0,0,0,0,0, 5,10,10,10,10,10,10,5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, 0,0,0,5,5,0,0,0],
  [-20,-10,-10,-5,-5,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,5,5,5,0,-10, -5,0,5,5,5,5,0,-5, 0,0,5,5,5,5,0,-5, -10,5,5,5,5,5,0,-10, -10,0,5,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20],
  [-30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -20,-30,-30,-40,-40,-30,-30,-20, -10,-20,-20,-20,-20,-20,-20,-10, 20,20,0,0,0,0,20,20, 20,30,10,0,0,10,30,20],
];
const KING_ENDGAME = [-50,-40,-30,-20,-20,-30,-40,-50, -30,-20,-10,0,0,-10,-20,-30, -30,-10,20,30,30,20,-10,-30, -30,-10,30,40,40,30,-10,-30, -30,-10,30,40,40,30,-10,-30, -30,-10,20,30,30,20,-10,-30, -30,-30,0,0,0,0,-30,-30, -50,-30,-30,-30,-30,-30,-30,-50];
const PASSED = [0, 120, 80, 50, 30, 15, 10, 0]; // by rows left to promotion, from the far side

// ---------- Hash keys ----------
let seed = 20270102;
const random32 = () => { // xorshift, so keys are the same on every run
  seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
  return seed;
};
const keys = (n) => Int32Array.from({ length: n }, random32);
const PIECE_A = keys(13 * 128), PIECE_B = keys(13 * 128), STATE_A = keys(145), STATE_B = keys(145);
const TURN = 144; // STATE: 0-15 castling, 16-143 en passant square, 144 side to move

const MATE = 30000;
class OutOfTime extends Error {}

export class Engine {
  constructor(fen) {
    this.table = new Map();
    this.killers = [];
    this.load(fen);
  }

  load(fen) {
    const [rows, turn, castling, ep, half] = fen.split(' ');
    this.board = new Int8Array(128);
    this.kings = { 1: -1, '-1': -1 };
    this.stack = [];
    this.a = this.b = 0;
    let sq = 0;
    for (const ch of rows) {
      if (ch === '/') sq += 8;
      else if (ch >= '1' && ch <= '8') sq += Number(ch);
      else {
        const type = LETTERS.indexOf(ch.toLowerCase());
        this.put(sq++, ch === ch.toLowerCase() ? -type : type);
      }
    }
    this.turn = turn === 'w' ? 1 : -1;
    this.castling = [...castling].reduce((bits, c) => bits | (RIGHTS[c] ?? 0), 0);
    this.ep = ep === '-' ? -1 : squareIndex(ep);
    this.half = Number(half ?? 0);
    this.past = [];
  }

  put(sq, piece) { // place on an empty square
    this.board[sq] = piece;
    if (piece === 6 || piece === -6) this.kings[piece > 0 ? 1 : -1] = sq;
    this.toggle(sq, piece);
  }
  toggle(sq, piece) {
    const i = (piece + 6) * 128 + sq;
    this.a ^= PIECE_A[i];
    this.b ^= PIECE_B[i];
  }
  key() {
    let a = this.a ^ STATE_A[this.castling], b = this.b ^ STATE_B[this.castling];
    if (this.ep >= 0) { a ^= STATE_A[16 + this.ep]; b ^= STATE_B[16 + this.ep]; }
    if (this.turn < 0) { a ^= STATE_A[TURN]; b ^= STATE_B[TURN]; }
    return (a >>> 0) * 2097152 + (b >>> 11); // 53 bits
  }

  attacked(sq, by) {
    const { board } = this;
    for (const d of [15, 17]) {
      const s = sq + by * d; // a white pawn sits below the square it attacks
      if (!(s & 136) && board[s] === by) return true;
    }
    for (const d of KNIGHT) if (!((sq + d) & 136) && board[sq + d] === 2 * by) return true;
    for (const d of ALL) {
      const slider = d % 16 === 0 || d === 1 || d === -1 ? 4 : 3;
      for (let s = sq + d, n = 1; !(s & 136); s += d, n++) {
        const p = board[s] * by;
        if (!p) { if (board[s]) break; continue; }
        if (p === slider || p === 5 || (p === 6 && n === 1)) return true;
        break;
      }
    }
    return false;
  }
  inCheck(side = this.turn) { return this.attacked(this.kings[side], -side); }

  /** Pseudo-legal moves; make() rejects the ones that leave the king in check. */
  moves(capturesOnly = false) {
    const { board, turn } = this, list = [];
    const add = (f, t, flag = 0) => list.push(f | (t << 7) | (flag << 17));
    const addPawn = (f, t, flag) => {
      if (t >> 4 === 0 || t >> 4 === 7) for (const p of [5, 4, 3, 2]) list.push(f | (t << 7) | (p << 14));
      else add(f, t, flag);
    };
    for (let f = 0; f < 120; f++) {
      if (f & 136) { f += 7; continue; }
      const type = board[f] * turn;
      if (type <= 0) continue;
      if (type === 1) {
        const up = -16 * turn, one = f + up;
        if (!board[one] && (!capturesOnly || one >> 4 === 0 || one >> 4 === 7)) {
          addPawn(f, one);
          if (!capturesOnly && f >> 4 === (turn > 0 ? 6 : 1) && !board[one + up]) add(f, one + up, DOUBLE);
        }
        for (const t of [one - 1, one + 1]) {
          if (t & 136) continue;
          if (board[t] * turn < 0) addPawn(f, t);
          else if (t === this.ep) add(f, t, EP);
        }
        continue;
      }
      for (const d of STEPS[type]) {
        for (let t = f + d; !(t & 136); t += d) {
          const p = board[t] * turn;
          if (p > 0) break;
          if (p < 0) { add(f, t); break; }
          if (!capturesOnly) add(f, t);
          if (type === 2 || type === 6) break;
        }
      }
    }
    if (!capturesOnly) {
      const k = turn > 0 ? 116 : 4, rights = turn > 0 ? this.castling : this.castling >> 2;
      if (rights & 3 && !this.attacked(k, -turn)) {
        if (rights & 1 && !board[k + 1] && !board[k + 2] && !this.attacked(k + 1, -turn)) add(k, k + 2, CASTLE);
        if (rights & 2 && !board[k - 1] && !board[k - 2] && !board[k - 3] && !this.attacked(k - 1, -turn)) add(k, k - 2, CASTLE);
      }
    }
    return list;
  }

  /** Plays a move. Returns false, with the position unchanged, if it is illegal. */
  make(m) {
    const { board, turn } = this, f = from(m), t = to(m), flag = flags(m), piece = board[f];
    const takenAt = flag & EP ? t + 16 * turn : t, taken = board[takenAt];
    this.stack.push([m, piece, taken, this.castling, this.ep, this.half, this.a, this.b]);
    this.past.push(this.key());
    if (taken) { this.toggle(takenAt, taken); board[takenAt] = 0; }
    this.toggle(f, piece);
    board[f] = 0;
    this.put(t, promo(m) ? promo(m) * turn : piece);
    if (flag & CASTLE) {
      const [rf, rt] = t > f ? [t + 1, t - 1] : [t - 2, t + 1];
      this.toggle(rf, 4 * turn);
      board[rf] = 0;
      this.put(rt, 4 * turn);
    }
    this.castling &= ~(LOSES_RIGHTS[f] | LOSES_RIGHTS[t]);
    this.ep = flag & DOUBLE ? (f + t) >> 1 : -1;
    this.half = taken || piece === turn ? 0 : this.half + 1;
    this.turn = -turn;
    if (!this.attacked(this.kings[turn], -turn)) return true;
    this.undo();
    return false;
  }

  undo() {
    const [m, piece, taken, castling, ep, half, a, b] = this.stack.pop();
    const { board } = this, turn = -this.turn, f = from(m), t = to(m);
    this.past.pop();
    board[t] = 0;
    board[f] = piece;
    if (piece === 6 * turn) this.kings[turn] = f;
    if (taken) board[flags(m) & EP ? t + 16 * turn : t] = taken;
    if (flags(m) & CASTLE) {
      const [rf, rt] = t > f ? [t + 1, t - 1] : [t - 2, t + 1];
      board[rt] = 0;
      board[rf] = 4 * turn;
    }
    Object.assign(this, { castling, ep, half, a, b, turn });
  }

  legalMoves() {
    return this.moves().filter((m) => this.make(m) && (this.undo(), true));
  }

  /** Score in centipawns for the side to move. */
  evaluate() {
    const { board } = this;
    let score = 0, heavy = 0, bishopsW = 0, bishopsB = 0;
    for (let s = 0; s < 120; s++) {
      if (s & 136) { s += 7; continue; }
      const p = board[s];
      if (!p) continue;
      const side = p > 0 ? 1 : -1, type = p * side;
      if (type === 6) continue;
      const row = side > 0 ? s >> 4 : 7 - (s >> 4);
      score += side * (VALUE[type] + TABLES[type][row * 8 + (s & 7)]);
      if (type > 1) heavy += VALUE[type];
      if (p === 3) bishopsW++;
      if (p === -3) bishopsB++;
      if (type === 1 && this.passed(s, side)) score += side * PASSED[row];
    }
    score += (bishopsW > 1 ? 30 : 0) - (bishopsB > 1 ? 30 : 0);
    const table = heavy < 2700 ? KING_ENDGAME : TABLES[6], w = this.kings[1], b = this.kings[-1];
    score += table[(w >> 4) * 8 + (w & 7)] - table[(7 - (b >> 4)) * 8 + (b & 7)];
    if (heavy < 2700 && Math.abs(score) > 300) { // winning endgame: push the king to the edge and close in
      const lead = Math.sign(score), loser = lead > 0 ? b : w;
      const edge = Math.abs((loser >> 4) - 3.5) + Math.abs((loser & 7) - 3.5);
      const apart = Math.abs((w >> 4) - (b >> 4)) + Math.abs((w & 7) - (b & 7));
      score += Math.round(lead * (edge * 8 + (14 - apart) * 4));
    }
    return score * this.turn;
  }
  passed(s, side) {
    for (let r = s - 16 * side; !(r & 136); r -= 16 * side)
      for (const q of [r - 1, r, r + 1]) if (!(q & 136) && this.board[q] === -side) return false;
    return true;
  }

  order(moves, best, ply) {
    const { board } = this, killer = this.killers[ply];
    const score = (m) => {
      if (m === best) return 1e6;
      const taken = flags(m) & EP ? 1 : Math.abs(board[to(m)]);
      if (taken || promo(m)) return 1e4 + 10 * (VALUE[taken] + VALUE[promo(m)]) - Math.abs(board[from(m)]);
      return m === killer ? 9000 : 0;
    };
    return moves.map((m) => [score(m), m]).sort((x, y) => y[0] - x[0]).map((x) => x[1]);
  }

  tick() {
    if ((++this.nodes & 1023) === 0 && performance.now() > this.deadline) throw new OutOfTime();
  }

  /** Keep searching captures until the position is calm. */
  quiesce(alpha, beta) {
    this.tick();
    const stand = this.evaluate();
    if (stand >= beta) return stand;
    alpha = Math.max(alpha, stand);
    for (const m of this.order(this.moves(true), 0, 0)) {
      if (!this.make(m)) continue;
      const score = -this.quiesce(-beta, -alpha);
      this.undo();
      if (score >= beta) return score;
      alpha = Math.max(alpha, score);
    }
    return alpha;
  }

  search(depth, alpha, beta, ply, allowNull = true) {
    this.tick();
    const key = this.key();
    if (this.half >= 100) return 0;
    for (let i = this.past.length - 2; i >= 0 && i >= this.past.length - this.half; i -= 2) if (this.past[i] === key) return 0;
    const check = this.inCheck();
    if (check && ply < 40) depth++;
    if (depth <= 0) return this.quiesce(alpha, beta);

    const hit = this.table.get(key);
    if (hit && hit.depth >= depth) {
      if (hit.bound === 0 || (hit.bound > 0 ? hit.score >= beta : hit.score <= alpha)) return hit.score;
    }
    // Null move: if passing is still good enough, the real move will be too.
    if (allowNull && depth >= 3 && !check && Math.abs(beta) < 20000 && this.hasPieces() && this.evaluate() >= beta) {
      const { ep } = this;
      this.past.push(key);
      this.ep = -1; this.turn = -this.turn;
      let score;
      try { score = -this.search(depth - 3, -beta, -beta + 1, ply + 1, false); }
      finally { this.turn = -this.turn; this.ep = ep; this.past.pop(); }
      if (score >= beta) return beta;
    }

    const start = alpha;
    let best = -Infinity, bestMove = 0;
    for (const m of this.order(this.moves(), hit?.move, ply)) {
      const quiet = !this.board[to(m)] && !promo(m);
      if (!this.make(m)) continue;
      const score = -this.search(depth - 1, -beta, -alpha, ply + 1);
      this.undo();
      if (score > best) { best = score; bestMove = m; }
      alpha = Math.max(alpha, score);
      if (alpha >= beta) { if (quiet) this.killers[ply] = m; break; }
    }
    if (!bestMove) return check ? ply - MATE : 0;
    if (Math.abs(best) < 20000) {
      if (this.table.size > 400_000) this.table.clear();
      this.table.set(key, { depth, score: best, move: bestMove, bound: best >= beta ? 1 : best <= start ? -1 : 0 });
    }
    return best;
  }
  hasPieces() {
    for (let s = 0; s < 120; s++) if (!(s & 136)) { const p = this.board[s] * this.turn; if (p > 1 && p < 6) return true; }
    return false;
  }

  /** Scores every move to a fixed depth, then blurs the scores so play varies and errs. */
  pickLoose(depth, noise) {
    this.nodes = 0;
    this.deadline = Infinity;
    let best = -Infinity, pick = 0;
    for (const m of this.legalMoves()) {
      this.make(m);
      const score = -this.search(depth - 1, -Infinity, Infinity, 1) + Math.random() * noise;
      this.undo();
      if (score > best) { best = score; pick = m; }
    }
    return pick;
  }

  /** Searches deeper and deeper until time runs out. */
  pickBest(ms) {
    this.nodes = 0;
    this.deadline = performance.now() + ms;
    let moves = this.order(this.legalMoves(), 0, 0), pick = moves[0];
    const depthBefore = this.stack.length;
    try {
      for (let depth = 1; depth <= 40 && moves.length > 1; depth++) {
        let alpha = -Infinity, best = pick;
        for (const m of moves) {
          this.make(m);
          const score = -this.search(depth - 1, -Infinity, -alpha, 1);
          this.undo();
          if (score > alpha) { alpha = score; best = m; }
        }
        pick = best;
        moves = [pick, ...moves.filter((m) => m !== pick)];
        if (alpha > 20000) break; // mate found
      }
    } catch (err) {
      if (!(err instanceof OutOfTime)) throw err;
      while (this.stack.length > depthBefore) this.undo();
    }
    return pick;
  }
}

/** fens: every position of the game so far, the current one last. Returns { from, to, promotion }. */
export function chooseMove(fens, level, ms = 1000) {
  const engine = new Engine(fens.at(-1));
  const past = fens.slice(0, -1).map((fen) => new Engine(fen).key());
  engine.past = past;
  let m;
  if (level === 'easy') m = engine.pickLoose(1, 220);
  else if (level === 'medium') m = engine.pickLoose(3, 40);
  else m = fens.length <= 6 ? engine.pickLoose(3, 15) : engine.pickBest(ms); // vary the openings
  if (!m) return null;
  return { from: squareName(from(m)), to: squareName(to(m)), promotion: promo(m) ? LETTERS[promo(m)] : undefined };
}
