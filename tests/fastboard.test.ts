/**
 * Cross-checks the AI's mutable FastBoard against the pure core rules engine:
 * random playouts must agree on legal turns, ownership counters, phase,
 * results, and undo must restore the exact previous position.
 */
import { describe, expect, it } from 'vitest';
import {
  CELL_COUNT, applyMove, legalPlacements, legalSows, newGame, ownerOf, squaresOwned, wellsOwned,
  type GameState, type PlaceMove, type Player,
} from '../src/core';
import {
  FastBoard, NO_RESULT, DRAW, PH_OVER, PH_PLACE, PH_SOW, MAX_TURNS, encodeTurn, sowCodeOf, turnToMoves,
} from '../src/ai/fastboard';
import { makeRng } from '../src/ai/rng';

/** Asserts that a FastBoard and a core GameState describe the same position. */
function expectSame(f: FastBoard, s: GameState): void {
  for (let c = 0; c < CELL_COUNT; c++) {
    expect([f.b0[c], f.b1[c]]).toEqual(s.beads[c]);
    expect(f.last[c]).toBe(s.lastSower[c]);
    const o = ownerOf(s, c);
    expect(f.owner(c)).toBe(o === null ? -1 : o);
  }
  for (const p of [0, 1] as Player[]) {
    expect(f.sq[p]).toBe(squaresOwned(s, p));
    expect(f.wells[p]).toBe(wellsOwned(s, p));
    expect(f.supply[p]).toBe(s.supply[p]);
  }
  expect(f.toMove).toBe(s.toMove);
  expect(f.turnsPlayed).toBe(s.turnsPlayed);
  expect(f.phase).toBe(s.phase === 'place' ? PH_PLACE : s.phase === 'sow' ? PH_SOW : PH_OVER);
  const w = s.result ? (s.result.winner === null ? DRAW : s.result.winner) : NO_RESULT;
  expect(f.winner).toBe(w);
}

/** Snapshot of a FastBoard's observable fields, for undo checks. */
function snap(f: FastBoard): string {
  return JSON.stringify([
    Array.from(f.b0), Array.from(f.b1), Array.from(f.nb0), Array.from(f.nb1), Array.from(f.last),
    Array.from(f.supply), Array.from(f.sq), Array.from(f.wells), f.toMove, f.phase, f.turnsPlayed, f.winner,
  ]);
}

describe('FastBoard mirrors the core engine', () => {
  it('agrees with applyMove over random playouts, and undo restores the position', () => {
    const rng = makeRng(7);
    const buf = new Int32Array(MAX_TURNS);
    for (let game = 0; game < 12; game++) {
      let s = newGame();
      const f = FastBoard.fromState(s);
      while (!s.result) {
        const n = f.genTurns(buf);
        // The sow-phase turn count must match legalSows exactly.
        if (s.phase === 'sow') expect(n).toBe(legalSows(s).length);
        // Place-phase turns must start on exactly the engine's legal placements.
        if (s.phase === 'place') {
          const cells = new Set(Array.from(buf.subarray(0, n), (c) => (turnToMoves(c).place as PlaceMove).cell));
          expect([...cells].sort((a, b) => a - b)).toEqual(legalPlacements(s).sort((a, b) => a - b));
        }
        const code = buf[Math.floor(rng() * n)];
        const before = snap(f);
        f.applyTurn(code);
        const after = snap(f);
        f.undoTurn(code);
        expect(snap(f)).toBe(before);
        f.applyTurn(code);
        expect(snap(f)).toBe(after);
        const { place, sow } = turnToMoves(code);
        if (place) s = applyMove(s, place);
        if (sow) s = applyMove(s, sow);
        expectSame(f, s);
      }
    }
  });

  it('round-trips sow codes and turn codes', () => {
    const code = encodeTurn(5, sowCodeOf(5, [1, 0]));
    const { place, sow } = turnToMoves(code);
    expect(place).toEqual({ kind: 'place', cell: 5 });
    expect(sow).toEqual({ kind: 'sow', from: 5, dir: [1, 0] });
  });
});
