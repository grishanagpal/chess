import { chooseMove } from './engine.js';

onmessage = ({ data: { id, fens, level } }) => postMessage({ id, move: chooseMove(fens, level) });
