/**
 * Shared test helpers: building hand-made positions and playing games
 * between AI levels with the core rules engine.
 */
import {
  CELL_COUNT, applyMove, legalMoves, newGame, parseCell,
  type Cell, type GameResult, type GameState, type Player,
} from '../src/core';
import type { AiLevel } from '../src/ai/client';
import { planTurn, type SearchOptions } from '../src/ai/search';
import { makeRng } from '../src/ai/rng';

/** Bead layout entry: [cell name or index, dark beads, light beads, lastSower?]. */
export type Spot = [string | Cell, number, number, (Player | -1)?];

/**
 * Builds a state from a list of spots (all other cells empty). Supplies are
 * reduced so the total bead count stays 28 per player unless `supply` is given.
 */
export function makeState(spots: Spot[], over: Partial<GameState> = {}): GameState {
  const s = newGame();
  const used: [number, number] = [0, 0];
  for (const [where, d, l, last] of spots) {
    const c = typeof where === 'string' ? parseCell(where) : where;
    s.beads[c] = [d, l];
    used[0] += d;
    used[1] += l;
    if (last !== undefined) s.lastSower[c] = last;
    else if (d + l > 0) s.lastSower[c] = d >= l ? 0 : 1;
  }
  s.supply = [Math.max(0, 28 - used[0]), Math.max(0, 28 - used[1])];
  return { ...s, ...over };
}

/** Total beads of a player on the board plus supply (should stay constant). */
export function beadTotal(s: GameState, p: Player): number {
  let n = s.supply[p];
  for (let c = 0; c < CELL_COUNT; c++) n += s.beads[c][p];
  return n;
}

/** Plays a random legal half-move (seeded). */
export function randomMove(s: GameState, rng: () => number): GameState {
  const ms = legalMoves(s);
  return applyMove(s, ms[Math.floor(rng() * ms.length)]);
}

/**
 * Plays a whole game between two AI levels using planTurn (both halves of
 * each planned turn applied with the core engine). `randomOpening` full turns
 * are played at random first for variety. Returns the result and per-level
 * timing statistics.
 */
export function playGame(
  dark: AiLevel, light: AiLevel, seed: number, randomOpening = 2,
  opts: Partial<Record<AiLevel, SearchOptions>> = {},
): { result: GameResult; times: Record<string, number[]>; turns: number } {
  const rng = makeRng(seed);
  let s = newGame();
  const times: Record<string, number[]> = {};
  while (!s.result) {
    if (s.turnsPlayed < randomOpening) {
      s = randomMove(s, rng);
      continue;
    }
    const level = s.toMove === 0 ? dark : light;
    const plan = planTurn(s, level, { seed: Math.floor(rng() * 1e9), ...opts[level] });
    (times[level] ??= []).push(plan.ms);
    if (plan.place) s = applyMove(s, plan.place);
    s = applyMove(s, plan.sow);
  }
  return { result: s.result, times, turns: s.turnsPlayed };
}
