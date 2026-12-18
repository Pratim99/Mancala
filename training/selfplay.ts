/**
 * One-turn-look-ahead games for the learning-curve script (curve.ts).
 *
 * Both sides pick turns by looking ONE full turn ahead: every legal turn is
 * applied, the resulting position is scored, and the best one is played.
 * This is the same way the bots play during training (native/sown_train.c),
 * so it measures what the evaluation itself has learned, without any
 * deeper search on top.
 */
import { FastBoard, MAX_TURNS, NO_RESULT } from '../src/ai/fastboard';
import { evaluate } from '../src/ai/evaluate';
import { learnedEvaluate } from '../src/ai/features';
import { newGame } from '../src/core';
import type { Rng } from '../src/ai/rng';

/** Scores a position from player `me`'s point of view (higher = better for me). */
export type Scorer = (f: FastBoard, me: number) => number;

/** The hand-tuned evaluation that ships today (with the side-to-move threat term). */
export const classicScorer: Scorer = (f, me) => evaluate(f, me, true);

/** A scorer using the learned linear model with weights `w`. */
export function learnedScorer(w: ArrayLike<number>): Scorer {
  return (f, me) => learnedEvaluate(f, me, w);
}

/** Shared move buffer (one game at a time per thread). */
const moves = new Int32Array(MAX_TURNS);

/**
 * Plays `randomTurns` uniformly random turns on `f` to diversify openings.
 * Stops early if the game ends.
 */
export function randomOpening(f: FastBoard, randomTurns: number, rng: Rng): void {
  for (let t = 0; t < randomTurns && f.winner === NO_RESULT; t++) {
    const n = f.genTurns(moves);
    f.applyTurn(moves[Math.floor(rng() * n)]);
  }
}

/**
 * Picks the best one-turn-ahead move for the side to move under `score`.
 * Ties are broken at random. Returns the turn code.
 */
export function greedyTurn(f: FastBoard, score: Scorer, rng: Rng): number {
  const me = f.toMove;
  const n = f.genTurns(moves);
  let best = -Infinity;
  let bestCode = moves[0];
  let ties = 0;
  for (let i = 0; i < n; i++) {
    const code = moves[i];
    f.applyTurn(code);
    const s = score(f, me);
    f.undoTurn(code);
    if (s > best) {
      best = s;
      bestCode = code;
      ties = 1;
    } else if (s === best && rng() * ++ties < 1) {
      bestCode = code;
    }
  }
  return bestCode;
}

/**
 * Plays one game between two one-turn-ahead scorers from a fresh board
 * (after `opening` random turns). Returns the winner (0, 1) or -1 for a draw.
 */
export function playGreedyGame(dark: Scorer, light: Scorer, opening: number, rng: Rng): number {
  const f = FastBoard.fromState(newGame());
  randomOpening(f, opening, rng);
  while (f.winner === NO_RESULT) f.applyTurn(greedyTurn(f, f.toMove === 0 ? dark : light, rng));
  return f.winner;
}
