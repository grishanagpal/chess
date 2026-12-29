// Shared by the server and the browser.

/** Returns { winner: 'w' | 'b' | null, reason } if the position ends the game, else null. */
export function outcome(chess) {
  if (chess.isCheckmate()) return { winner: chess.turn() === 'w' ? 'b' : 'w', reason: 'checkmate' };
  if (chess.isStalemate()) return { winner: null, reason: 'stalemate' };
  if (chess.isInsufficientMaterial()) return { winner: null, reason: 'insufficient material' };
  if (chess.isThreefoldRepetition()) return { winner: null, reason: 'threefold repetition' };
  if (chess.isDrawByFiftyMoves()) return { winner: null, reason: 'the fifty-move rule' };
  return null;
}

/** Running out of time loses, unless the opponent has only a king left. */
export function timeoutOutcome(chess, flagged) {
  const other = flagged === 'w' ? 'b' : 'w';
  const canWin = chess.board().flat().some((p) => p && p.color === other && p.type !== 'k');
  return canWin ? { winner: other, reason: 'timeout' } : { winner: null, reason: 'timeout with only a king left' };
}

/** 'minutes+increment', or 'none' for no clock. Returns milliseconds, or null for no clock. */
export const TIME_CONTROLS = ['1+0', '3+2', '5+0', '10+0', '15+10', 'none'];
export function parseTc(tc) {
  if (tc === 'none') return null;
  const [min, inc] = tc.split('+').map(Number);
  return { base: min * 60000, inc: inc * 1000 };
}
