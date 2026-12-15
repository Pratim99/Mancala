/**
 * Optional search-speed benchmark (skipped unless BENCH=1): plans hard turns
 * on a fixed set of midgame positions and reports the average completed
 * depth, nodes searched and time per turn. Used to measure the effect of the
 * transposition table. Run with:
 *   BENCH=1 npx vitest run tests/ttbench.test.ts
 * Set BENCH_TT=0 to search without the transposition table.
 */
import { describe, expect, it } from 'vitest';
import { applyMove, newGame, type GameState } from '../src/core';
import { planTurn, type SearchOptions } from '../src/ai/search';
import { makeRng } from '../src/ai/rng';
import { randomMove } from './helpers';

const BENCH = Boolean(import.meta.env.BENCH);
const USE_TT = import.meta.env.BENCH_TT !== '0';
const TIME_MS = Number(import.meta.env.BENCH_MS ?? 1500);

/**
 * Builds deterministic benchmark positions: for each seed, a couple of random
 * opening turns, then medium-vs-medium play, sampling the position at the
 * start of fixed turn numbers (always at the start of a turn).
 */
export function benchPositions(seeds: number[], atTurns: number[]): GameState[] {
  const out: GameState[] = [];
  for (const seed of seeds) {
    const rng = makeRng(seed);
    let s = newGame();
    const want = new Set(atTurns);
    while (!s.result && want.size > 0) {
      if (s.phase !== 'sow' || s.supply[s.toMove] === 0) {
        if (want.has(s.turnsPlayed)) {
          out.push(s);
          want.delete(s.turnsPlayed);
        }
      }
      if (s.turnsPlayed < 2) {
        s = randomMove(s, rng);
        continue;
      }
      const plan = planTurn(s, 'medium', { seed: Math.floor(rng() * 1e9) });
      if (plan.place) s = applyMove(s, plan.place);
      s = applyMove(s, plan.sow);
    }
  }
  return out;
}

describe.skipIf(!BENCH)('search benchmark', () => {
  it('hard: depth / nodes / ms per turn', () => {
    const positions = benchPositions([11, 22, 33, 44], [12, 30, 48, 62]);
    const opts: SearchOptions = { seed: 5, timeMs: TIME_MS, tt: USE_TT } as SearchOptions;
    let depth = 0;
    let nodes = 0;
    let ms = 0;
    const depths: number[] = [];
    for (const s of positions) {
      const p = planTurn(s, 'hard', opts);
      depth += p.depth;
      nodes += p.nodes;
      ms += p.ms;
      depths.push(p.depth);
    }
    const n = positions.length;
    console.log(`TT=${USE_TT} positions=${n} avgDepth=${(depth / n).toFixed(2)} avgNodes=${Math.round(nodes / n)}`
      + ` avgMs=${(ms / n).toFixed(0)} nodes/ms=${(nodes / ms).toFixed(1)} depths=${depths.join(',')}`);
    expect(n).toBeGreaterThan(0);
  }, 600_000);
});
