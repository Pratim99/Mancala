/**
 * Tests for the AI's Zobrist hashing and transposition table: the
 * incremental hash must match a from-scratch hash and be restored exactly by
 * undo, keys must separate side to move and turn number, the table must
 * store, find and replace entries as documented, and the hard search with a
 * (cold or warm) table must still play legal moves, take a win in one and
 * block an immediate loss.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { RING_CELLS, applyMove, isLegal, legalSows, newGame, type GameState, type Player } from '../src/core';
import { FastBoard, MAX_TURNS, encodeTurn, sowCodeOf } from '../src/ai/fastboard';
import { TT_EXACT, TT_LOWER, TranspositionTable } from '../src/ai/tt';
import { clearSearchCache, planTurn } from '../src/ai/search';
import { makeRng } from '../src/ai/rng';
import { makeState, randomMove } from './helpers';

/** Short hard time budget for unit tests. */
const FAST = { timeMs: 300, tt: true };

/** True if `p` (to move in `s`) has some full turn that wins on wells at once. */
function canWinNow(s: GameState, p: Player): boolean {
  if (s.result || s.toMove !== p) return false;
  const starts = s.phase === 'place' ? RING_CELLS.map((cell) => applyMove(s, { kind: 'place', cell })) : [s];
  return starts.some((t) => legalSows(t).some((m) => applyMove(t, m).result?.winner === p));
}

beforeEach(() => clearSearchCache());

describe('Zobrist hashing', () => {
  it('incremental hash equals a from-scratch hash, and undo restores it, over random playouts', () => {
    const buf = new Int32Array(MAX_TURNS);
    for (let seed = 1; seed <= 6; seed++) {
      const rng = makeRng(seed);
      const f = FastBoard.fromState(newGame());
      const played: number[] = [];
      const keys: [number, number][] = [];
      while (f.winner === -2 && played.length < 120) {
        keys.push([f.keyLo(), f.keyHi()]);
        const n = f.genTurns(buf);
        const code = buf[Math.floor(rng() * n)];
        f.applyTurn(code);
        played.push(code);
        expect([f.hashLo, f.hashHi]).toEqual(f.computeHash());
      }
      // Unwind the whole game: every key must come back exactly.
      for (let i = played.length - 1; i >= 0; i--) {
        f.undoTurn(played[i]);
        expect([f.keyLo(), f.keyHi()]).toEqual(keys[i]);
        expect([f.hashLo, f.hashHi]).toEqual(f.computeHash());
      }
    }
  });

  it('fromState builds the same key as reaching the position turn by turn', () => {
    const rng = makeRng(77);
    let s = newGame();
    const f = FastBoard.fromState(s);
    for (let i = 0; i < 50 && !s.result; i++) {
      let place = -1;
      if (s.phase === 'place') {
        place = RING_CELLS[Math.floor(rng() * RING_CELLS.length)];
        s = applyMove(s, { kind: 'place', cell: place });
      }
      const sows = legalSows(s);
      const sow = sows[Math.floor(rng() * sows.length)];
      s = applyMove(s, sow);
      f.applyTurn(encodeTurn(place, sowCodeOf(sow.from, sow.dir)));
      const g = FastBoard.fromState(s);
      expect([f.keyLo(), f.keyHi()]).toEqual([g.keyLo(), g.keyHi()]);
    }
  });

  it('keys separate the side to move and the turn number', () => {
    const s = makeState([['c4', 1, 1], ['e5', 2, 0]]);
    const a = FastBoard.fromState(s);
    const b = FastBoard.fromState({ ...s, toMove: 1 });
    const c = FastBoard.fromState({ ...s, turnsPlayed: 3 });
    expect(a.hashLo).toBe(b.hashLo);
    expect([a.keyLo(), a.keyHi()]).not.toEqual([b.keyLo(), b.keyHi()]);
    expect([a.keyLo(), a.keyHi()]).not.toEqual([c.keyLo(), c.keyHi()]);
  });

  it('the last sower of a tied well changes the hash; of a plain square it does not', () => {
    const well = (last: Player) => FastBoard.fromState(makeState([['e6', 1, 1, last]]));
    const plain = (last: Player) => FastBoard.fromState(makeState([['e5', 1, 1, last]]));
    expect(well(0).hashLo).not.toBe(well(1).hashLo);
    expect(plain(0).hashLo).toBe(plain(1).hashLo);
  });
});

describe('TranspositionTable', () => {
  it('stores and finds an entry by its full 64-bit key', () => {
    const t = new TranspositionTable(4);
    t.store(5, 99, 3, 1, TT_EXACT, 1234, 777);
    const e = t.probe(5, 99);
    expect(e).toBeGreaterThanOrEqual(0);
    expect([t.score[e], t.best[e], t.depth[e], t.slot[e], t.flag[e]]).toEqual([1234, 777, 3, 1, TT_EXACT]);
    expect(t.probe(5, 98)).toBe(-1); // same slot, different high half
    expect(t.probe(6, 99)).toBe(-1);
  });

  it('keeps a deeper entry from the same search, but yields to newer searches', () => {
    const t = new TranspositionTable(4);
    t.store(1, 1, 4, 0, TT_EXACT, 10, 1);
    t.store(17, 2, 2, 0, TT_LOWER, 20, 2); // same slot (17 & 15 === 1), shallower
    expect(t.probe(1, 1)).toBeGreaterThanOrEqual(0);
    expect(t.probe(17, 2)).toBe(-1);
    t.newSearch();
    t.store(17, 2, 2, 0, TT_LOWER, 20, 2);
    expect(t.probe(17, 2)).toBeGreaterThanOrEqual(0);
    t.clear();
    expect(t.probe(17, 2)).toBe(-1);
  });
});

describe('hard search with the transposition table', () => {
  it('returns legal turns over a random game, with the table warm between turns', () => {
    const rng = makeRng(4);
    let s = newGame();
    for (let i = 0; i < 16 && !s.result; i++) s = randomMove(s, rng);
    for (let turn = 0; turn < 4 && !s.result; turn++) {
      const plan = planTurn(s, 'hard', { seed: turn, ...FAST });
      if (plan.place) {
        expect(isLegal(s, plan.place)).toBe(true);
        s = applyMove(s, plan.place);
      }
      expect(isLegal(s, plan.sow)).toBe(true);
      s = applyMove(s, plan.sow);
    }
  });

  it('takes an immediate win, cold and warm', () => {
    const s = makeState([
      ['b7', 2, 0], ['g7', 2, 0], ['b2', 2, 0], ['g2', 2, 0], ['e5', 1, 0], ['c4', 0, 2], ['d4', 0, 1],
    ]);
    for (let i = 0; i < 2; i++) {
      const plan = planTurn(s, 'hard', { seed: 1, ...FAST });
      const t = applyMove(plan.place ? applyMove(s, plan.place) : s, plan.sow);
      expect(t.result).toEqual({ winner: 0, reason: 'wells' });
    }
  });

  it('blocks the opponent\'s immediate 5-well win, cold and warm', () => {
    const s = makeState([
      ['b7', 0, 1], ['g7', 0, 1], ['b2', 0, 1], ['g2', 0, 1], ['e5', 0, 1], ['b6', 1, 0], ['g3', 2, 0], ['a1', 1, 0],
    ]);
    for (const seed of [1, 2, 3]) {
      const plan = planTurn(s, 'hard', { seed, ...FAST });
      const t = applyMove(plan.place ? applyMove(s, plan.place) : s, plan.sow);
      expect(t.result).toBeNull();
      expect(canWinNow(t, 1)).toBe(false);
    }
  });

  it('finds the same best score at a fixed depth with and without the table', () => {
    const rng = makeRng(12);
    let s = newGame();
    for (let i = 0; i < 24 && !s.result; i++) s = randomMove(s, rng);
    const opts = { seed: 3, timeMs: 1e9, maxDepth: 3 };
    const off = planTurn(s, 'hard', { ...opts, tt: false });
    const on = planTurn(s, 'hard', { ...opts, tt: true });
    expect(on.score).toBe(off.score);
  });
});
