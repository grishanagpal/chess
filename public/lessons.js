// Interactive lessons. The learner plays White and Black never replies.
//   stars   squares to reach with `piece`; the lesson is done when all are collected
//   valid   if given, a move that fails it is wrong: the lesson explains and resets
//   done    for lessons without stars: is the task complete after this move?
// Lessons with neither stars nor done are just for reading.
import { Chess, DEFAULT_POSITION } from 'chess.js';

// Some lessons leave out the kings, which chess.js normally insists on.
export const lessonBoard = (fen) => new Chess(fen, { skipValidation: true });

export const LESSONS = [
  {
    title: 'The board and the goal',
    text: 'Each side starts with 16 pieces. White moves first, then you take turns, one move each. You win by trapping the enemy king so it cannot escape. That is checkmate.',
    fen: DEFAULT_POSITION,
  },
  {
    title: 'The rook',
    text: 'A rook moves in straight lines, as far as it likes, but can’t jump over pieces. Any piece captures by landing on an enemy piece.',
    task: 'Move the rook to each star. Capture the pawn on the way.',
    fen: '8/8/8/5p2/8/8/8/R7 w - - 0 1', piece: 'r', stars: ['a5', 'f5'],
  },
  {
    title: 'The bishop',
    text: 'A bishop moves diagonally, as far as it likes. It always stays on squares of the same colour.',
    task: 'Collect the stars with the bishop.',
    fen: '8/4p3/8/8/8/8/8/2B5 w - - 0 1', piece: 'b', stars: ['g5', 'e7', 'b4'],
  },
  {
    title: 'The queen',
    text: 'The queen is the strongest piece. She moves like a rook and a bishop combined: straight or diagonal, any distance.',
    task: 'Collect the stars with the queen.',
    fen: '8/3p4/8/8/8/8/8/3Q4 w - - 0 1', piece: 'q', stars: ['d7', 'h3', 'a3'],
  },
  {
    title: 'The knight',
    text: 'A knight moves in an L: two squares one way, then one to the side. It is the only piece that can jump over others.',
    task: 'Jump out and collect the stars with the knight.',
    fen: '8/8/2p5/8/8/8/4PPPP/6N1 w - - 0 1', piece: 'n', stars: ['f3', 'e5', 'c6'],
  },
  {
    title: 'The king',
    text: 'The king moves one square in any direction, but never onto a square an enemy attacks. Here the rook guards the whole fourth row.',
    task: 'Walk the king to the stars, then capture the rook.',
    fen: '8/8/8/8/r7/8/8/4K3 w - - 0 1', piece: 'k', stars: ['d3', 'b3', 'a4'],
  },
  {
    title: 'Pawns move forward',
    text: 'A pawn moves one square straight ahead, and never backwards. On its first move it may go two squares.',
    task: 'Push the pawn to both stars.',
    fen: '8/8/8/8/8/8/4P3/8 w - - 0 1', piece: 'p', stars: ['e4', 'e5'],
  },
  {
    title: 'Pawns capture diagonally',
    text: 'Pawns don’t capture the way they move. They take a piece one square diagonally ahead, and a piece straight ahead blocks them.',
    task: 'Capture all three pieces with the pawn.',
    fen: '8/8/2p5/3n4/2p5/3P4/8/8 w - - 0 1', piece: 'p', stars: ['c4', 'd5', 'c6'],
    valid: (m) => !!m.captured,
    wrong: () => 'That was a plain step forward. Capture diagonally instead.',
  },
  {
    title: 'Promotion',
    text: 'A pawn that reaches the far side becomes a queen, rook, bishop or knight. You choose, and it is nearly always a queen.',
    task: 'Take the pawn to the end of the board.',
    fen: '8/8/1P6/8/8/8/8/8 w - - 0 1', piece: 'p', stars: ['b8'],
  },
  {
    title: 'Check',
    text: 'When a king is attacked, it is in check and must be made safe at once. You can move the king, block the attack or capture the attacker.',
    task: 'The rook is attacking your king. Get out of check.',
    fen: 'k3r3/8/8/1B6/8/8/8/4K3 w - - 0 1',
    done: () => true,
    praise: (m) => (m.captured ? 'You captured the attacker.' : m.piece === 'k' ? 'You moved the king to safety.' : 'You blocked the attack.'),
  },
  {
    title: 'Checkmate',
    text: 'If a king is in check and nothing can save it, that is checkmate and the game is over. The king itself is never actually captured.',
    task: 'Checkmate the black king in one move.',
    fen: '6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1',
    valid: (m, chess) => chess.isCheckmate(), done: () => true,
    wrong: () => 'Not checkmate yet. The king is stuck behind its own pawns, so attack along the last row.',
  },
  {
    title: 'Castling',
    text: 'Once per game, the king can move two squares towards a rook, and the rook hops to its other side. Neither may have moved before, the squares between must be empty, and the king can’t start in, pass through or land in check.',
    task: 'Castle: move the king two squares left or right.',
    fen: '4k3/8/8/8/8/8/5PPP/R3K2R w KQ - 0 1',
    valid: (m) => m.isKingsideCastle() || m.isQueensideCastle(), done: () => true,
    wrong: () => 'That wasn’t castling. Move the king two squares sideways.',
  },
  {
    title: 'En passant',
    text: 'If an enemy pawn moves two squares and lands right beside your pawn, you may capture it as if it had moved only one. You must do it on your very next move.',
    task: 'Black just played the pawn from d7 to d5. Capture it en passant.',
    fen: '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1',
    valid: (m) => m.isEnPassant(), done: () => true,
    wrong: () => 'Move your pawn diagonally to d6, behind the black pawn.',
  },
  {
    title: 'Stalemate and other draws',
    text: 'If a player has no legal move but isn’t in check, it is stalemate: a draw. It is also a draw if both agree, if neither side can checkmate, if a position occurs three times, or after 50 moves each without a capture or pawn move.',
    task: 'You are winning. Checkmate in one move, without giving stalemate.',
    fen: '7k/8/5K2/8/8/8/8/6Q1 w - - 0 1',
    valid: (m, chess) => chess.isCheckmate(), done: () => true,
    wrong: (chess) => (chess.isStalemate() ? 'Stalemate! Black can’t move but isn’t in check, so it’s a draw.' : 'Not checkmate. Bring the queen next to the king, protected by yours.'),
  },
];

/**
 * Applies a move to a lesson in progress ({ chess, stars }).
 * Returns { move, state: 'wrong' | 'done' | 'going', note, chess, stars }.
 */
export function lessonMove(lesson, { chess, stars }, from, to, promotion) {
  const move = chess.move({ from, to, promotion });
  if (lesson.valid && !lesson.valid(move, chess)) return { move, state: 'wrong', note: lesson.wrong(chess), chess, stars };
  const left = stars.filter((sq) => !(sq === to && move.piece === lesson.piece));
  if (lesson.stars ? !left.length : lesson.done(move, chess)) {
    return { move, state: 'done', note: lesson.praise?.(move) ?? 'Well done!', chess, stars: left };
  }
  // White moves again.
  const fen = chess.fen().split(' ');
  fen[1] = 'w';
  fen[3] = '-';
  return { move, state: 'going', note: '', chess: lessonBoard(fen.join(' ')), stars: left };
}
