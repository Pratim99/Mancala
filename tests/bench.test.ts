/**
 * Optional self-play benchmark (skipped unless BENCH=1): measures time per
 * turn for each level and win rates between levels with alternating colours.
 * Run with: BENCH=1 npx vitest run tests/bench.test.ts
 */
import { describe, expect, it } from 'vitest';
import type { AiLevel } from '../src/ai/client';
import { playGame } from './helpers';

const BENCH = Boolean(import.meta.env.BENCH);
const GAMES = Number(import.meta.env.BENCH_GAMES ?? 10);

/** Plays `GAMES` games a vs b (alternating colours) and logs results and timings. */
function match(a: AiLevel, b: AiLevel): void {
  let winsA = 0;
  let winsB = 0;
  let draws = 0;
  const reasons: Record<string, number> = {};
  const times: Record<string, number[]> = {};
  for (let g = 0; g < GAMES; g++) {
    const aDark = g % 2 === 0;
    const r = playGame(aDark ? a : b, aDark ? b : a, 1000 + g);
    for (const [k, v] of Object.entries(r.times)) (times[k] ??= []).push(...v);
    reasons[r.result.reason] = (reasons[r.result.reason] ?? 0) + 1;
    if (r.result.winner === null) draws++;
    else if ((r.result.winner === 0) === aDark) winsA++;
    else winsB++;
  }
  const t = Object.entries(times).map(([k, v]) => {
    const avg = v.reduce((x, y) => x + y, 0) / v.length;
    return `${k}: avg ${avg.toFixed(1)} ms, max ${Math.max(...v).toFixed(1)} ms`;
  });
  console.log(`${a} vs ${b}: ${winsA}-${winsB} (draws ${draws}) reasons ${JSON.stringify(reasons)} | ${t.join('; ')}`);
  expect(winsA + winsB + draws).toBe(GAMES);
}

describe.skipIf(!BENCH)('self-play benchmark', () => {
  it('medium vs easy', () => match('medium', 'easy'), 600_000);
  it('hard vs medium', () => match('hard', 'medium'), 3_600_000);
});
