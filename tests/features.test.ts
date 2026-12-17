/**
 * Tests for the learned evaluation (src/ai/features.ts): the shipped weights
 * fit the feature vector, the features are colour-symmetric (swapping Dark
 * and Light negates them, so one weight vector serves both players), finished
 * games get decisive scores, and a search using the learned evaluation still
 * takes an immediate win and blocks an immediate loss.
 */
import { describe, expect, it } from 'vitest';
import {
  applyMove, newGame, wellsOwned, type GameState, type Player,
} from '../src/core';
import { FastBoard } from '../src/ai/fastboard';
import { FEATURE_COUNT, extractFeatures, learnedEvaluate } from '../src/ai/features';
import { LEARNED_WEIGHTS } from '../src/ai/learnedWeights';
import { WIN_THRESHOLD } from '../src/ai/evaluate';
import { planTurn } from '../src/ai/search';
import { makeRng } from '../src/ai/rng';
import { makeState, randomMove } from './helpers';

/** Returns `s` with the two colours swapped (beads, last sowers, supplies, side to move). */
function swapColours(s: GameState): GameState {
  const flip = (p: Player | -1): Player | -1 => (p === -1 ? -1 : ((1 - p) as Player));
  return {
    ...s,
    beads: s.beads.map(([d, l]) => [l, d] as [number, number]),
    lastSower: s.lastSower.map(flip),
    supply: [s.supply[1], s.supply[0]],
    toMove: (1 - s.toMove) as Player,
  };
}

describe('learned evaluation', () => {
  it('ships one weight per feature, all finite', () => {
    expect(LEARNED_WEIGHTS.length).toBe(FEATURE_COUNT);
    for (const w of LEARNED_WEIGHTS) expect(Number.isFinite(w)).toBe(true);
  });

  it('features negate when the colours are swapped', () => {
    const rng = makeRng(11);
    const a = new Float64Array(FEATURE_COUNT);
    const b = new Float64Array(FEATURE_COUNT);
    for (let g = 0; g < 20; g++) {
      let s = newGame();
      for (let i = 0; i < 20 + g * 3 && !s.result; i++) s = randomMove(s, rng);
      if (s.result || s.phase !== 'place') continue;
      extractFeatures(FastBoard.fromState(s), a);
      extractFeatures(FastBoard.fromState(swapColours(s)), b);
      for (let i = 0; i < FEATURE_COUNT; i++) expect(b[i]).toBeCloseTo(-a[i], 12);
    }
  });

  it('scores a finished game decisively', () => {
    let s = makeState([['b7', 2, 0], ['g7', 2, 0], ['b2', 2, 0], ['g2', 2, 0], ['e5', 1, 0], ['c4', 0, 2]]);
    s = applyMove(s, { kind: 'place', cell: 0 });
    s = applyMove(s, { kind: 'sow', from: 45, dir: [-1, 0] }); // e5 north onto the e6 well
    expect(s.result?.winner).toBe(0);
    expect(wellsOwned(s, 0)).toBe(5);
    const f = FastBoard.fromState(s);
    expect(learnedEvaluate(f, 0)).toBeGreaterThanOrEqual(WIN_THRESHOLD);
    expect(learnedEvaluate(f, 1)).toBeLessThanOrEqual(-WIN_THRESHOLD);
  });

  it('hard with the learned evaluation takes an immediate win', () => {
    const s = makeState([['b7', 2, 0], ['g7', 2, 0], ['b2', 2, 0], ['g2', 2, 0], ['e5', 1, 0], ['c4', 0, 2], ['d4', 0, 1]]);
    const plan = planTurn(s, 'hard', { seed: 1, timeMs: 300, learned: true });
    let t = s;
    if (plan.place) t = applyMove(t, plan.place);
    t = applyMove(t, plan.sow);
    expect(t.result?.winner).toBe(0);
  });

  it('hard with the learned evaluation blocks an immediate loss', () => {
    // Light holds four outer wells by one bead and threatens e5 -> e6 for a fifth.
    const s = makeState([
      ['b7', 0, 1], ['g7', 0, 1], ['b2', 0, 1], ['g2', 0, 1], ['e5', 0, 1],
      ['b6', 1, 0], ['g3', 2, 0], ['a1', 1, 0],
    ]);
    const plan = planTurn(s, 'hard', { seed: 2, timeMs: 300, learned: true });
    let t = s;
    if (plan.place) t = applyMove(t, plan.place);
    t = applyMove(t, plan.sow);
    expect(t.result).toBeNull();
    // Whatever Light does next, it must not win at once.
    const reply = planTurn(t, 'hard', { seed: 3, timeMs: 300, learned: true });
    let u = t;
    if (reply.place) u = applyMove(u, reply.place);
    u = applyMove(u, reply.sow);
    expect(u.result?.winner === 1 && u.result.reason === 'wells').toBe(false);
  });
});
