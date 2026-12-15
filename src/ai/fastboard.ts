/**
 * FastBoard: a mutable, typed-array mirror of the Five Wells rules used only
 * inside the AI search.
 *
 * The public rules engine (src/core) is pure and allocates a fresh GameState
 * for every half-move, which is ideal for the UI but far too slow for a search
 * that visits hundreds of thousands of positions. FastBoard applies and undoes
 * whole TURNS (an optional placement followed by a sow) in place, keeping
 * ownership counts, well counts and neighbour-bead sums up to date
 * incrementally so that static evaluation is O(64).
 *
 * It must reproduce src/core/rules.ts exactly (ownership incl. the tied-well
 * rule, the wells win only for the mover, the turn limit and fallback score,
 * and the "no legal sow -> skip" edge case); tests/fastboard.test.ts checks
 * this against the core engine with random playouts.
 *
 * Turn encoding (a plain integer, so move lists are Int32Arrays):
 *   code = (placeCell + 1) << 10 | sowCode
 *   placeCell + 1 === 0 means "no placement" (sow-only turn)
 *   sowCode = from * 8 + dirIndex, or PASS_SOW when the player has no legal sow.
 */
import {
  CELL_COUNT, DIRECTIONS, RING_CELLS, SIZE, WELLS, isField, isRing,
  type Cell, type GameState, type Move, type Player,
} from '../core';

/** Sow code meaning "no sow available, the turn is skipped". */
export const PASS_SOW = 1023;

/** Phase codes used internally: 0 = place, 1 = sow, 2 = over. */
export const PH_PLACE = 0;
export const PH_SOW = 1;
export const PH_OVER = 2;

/** `winner` value while the game is still running. */
export const NO_RESULT = -2;
/** `winner` value for a drawn game. */
export const DRAW = -1;

/** Upper bound on the number of turns in one position (36 placements x 800 sows). */
export const MAX_TURNS = 36 * 800;

/** 1 for field cells, 0 for ring cells. */
export const FIELD = new Uint8Array(CELL_COUNT);
/** 1 for the 8 wells. */
export const WELL = new Uint8Array(CELL_COUNT);
/** Centre weight per field cell (0 at the field edge up to 3 in the middle), as in engine.c. */
export const CENTER_W = new Uint8Array(CELL_COUNT);
/** FIELD neighbours of each cell, 8 slots per cell, padded with -1. */
export const FIELD_NB = new Int16Array(CELL_COUNT * 8).fill(-1);
/** Cell-index step for each of the 8 directions. */
export const DIR_STEP = new Int8Array(8);
/** MAX_STEPS[cell * 8 + d] = how many steps fit on the board from `cell` in direction d. */
export const MAX_STEPS = new Uint8Array(CELL_COUNT * 8);

/** Fills the geometry tables above once at module load. */
(function initGeometry(): void {
  for (let d = 0; d < 8; d++) DIR_STEP[d] = DIRECTIONS[d][0] * SIZE + DIRECTIONS[d][1];
  for (const w of WELLS) WELL[w] = 1;
  for (let c = 0; c < CELL_COUNT; c++) {
    const r = Math.floor(c / SIZE);
    const col = c % SIZE;
    FIELD[c] = isField(c) ? 1 : 0;
    if (FIELD[c]) {
      const dr = r < 5 ? r - 1 : 8 - r;
      const dc = col < 5 ? col - 1 : 8 - col;
      CENTER_W[c] = Math.min(dr, dc);
    }
    let k = 0;
    for (let d = 0; d < 8; d++) {
      const [ddr, ddc] = DIRECTIONS[d];
      const nr = r + ddr;
      const nc = col + ddc;
      if (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE && !isRing(nr * SIZE + nc)) {
        FIELD_NB[c * 8 + k++] = nr * SIZE + nc;
      }
      let steps = 0;
      let rr = r + ddr;
      let cc = col + ddc;
      while (rr >= 0 && rr < SIZE && cc >= 0 && cc < SIZE) {
        steps++;
        rr += ddr;
        cc += ddc;
      }
      MAX_STEPS[c * 8 + d] = steps;
    }
  }
})();

/** The 36 ring cells as a typed array (same order as core RING_CELLS). */
const RING = Int16Array.from(RING_CELLS);

/** Builds a turn code from an optional placement cell (-1 for none) and a sow code. */
export function encodeTurn(place: number, sow: number): number {
  return ((place + 1) << 10) | sow;
}

/** Placement cell of a turn code, or -1 if the turn has no placement. */
export function turnPlace(code: number): number {
  return (code >> 10) - 1;
}

/** Sow code (from * 8 + dir, or PASS_SOW) of a turn code. */
export function turnSow(code: number): number {
  return code & 1023;
}

/** Converts a turn code into the core half-moves it consists of. */
export function turnToMoves(code: number): { place: Move | null; sow: Move | null } {
  const p = turnPlace(code);
  const s = turnSow(code);
  return {
    place: p >= 0 ? { kind: 'place', cell: p } : null,
    sow: s === PASS_SOW ? null : { kind: 'sow', from: s >> 3, dir: DIRECTIONS[s & 7] },
  };
}

/** Returns a sow move's code (from * 8 + direction index). */
export function sowCodeOf(from: Cell, dir: readonly [number, number]): number {
  const d = DIRECTIONS.findIndex((x) => x[0] === dir[0] && x[1] === dir[1]);
  return from * 8 + d;
}

/**
 * Mutable game position with turn-level apply/undo. All fields are public
 * for speed; only the AI reads them.
 */
export class FastBoard {
  /** Beads per cell for player 0 (b0) and player 1 (b1). */
  readonly b0 = new Uint8Array(CELL_COUNT);
  readonly b1 = new Uint8Array(CELL_COUNT);
  /** Sum of each player's beads on the 8 neighbours of each field cell. */
  readonly nb0 = new Int16Array(CELL_COUNT);
  readonly nb1 = new Int16Array(CELL_COUNT);
  /** Who last sowed onto each cell, -1 for nobody. */
  readonly last = new Int8Array(CELL_COUNT).fill(-1);
  /** Beads left in each player's supply. */
  readonly supply = new Int32Array(2);
  /** Field squares owned by each player. */
  readonly sq = new Int32Array(2);
  /** Wells owned by each player. */
  readonly wells = new Int32Array(2);
  /** Player to move. */
  toMove: Player = 0;
  /** PH_PLACE / PH_SOW / PH_OVER. */
  phase = PH_PLACE;
  /** Completed turns. */
  turnsPlayed = 0;
  /** Turn limit of the game. */
  turnLimit = 76;
  /** Wells needed to win. */
  wellsToWin = 5;
  /** NO_RESULT, DRAW, or the winning player. */
  winner = NO_RESULT;
  /** Number of applyTurn calls so far (used by search for time checks and stats). */
  applied = 0;

  /** Undo stack for scalars: toMove, phase, turnsPlayed, winner, sow count. */
  private readonly undoStack = new Int32Array(5 * 512);
  private usp = 0;
  /** Undo stack of previous lastSower values for sown cells. */
  private readonly lastStack = new Int8Array(64 * 512);
  private lsp = 0;

  /** Creates a FastBoard mirroring a core GameState (the state is not retained). */
  static fromState(s: GameState): FastBoard {
    const f = new FastBoard();
    for (let c = 0; c < CELL_COUNT; c++) {
      f.last[c] = s.lastSower[c];
      f.addBeads(c, 0, s.beads[c][0]);
      f.addBeads(c, 1, s.beads[c][1]);
    }
    f.supply[0] = s.supply[0];
    f.supply[1] = s.supply[1];
    f.toMove = s.toMove;
    f.phase = s.phase === 'place' ? PH_PLACE : s.phase === 'sow' ? PH_SOW : PH_OVER;
    f.turnsPlayed = s.turnsPlayed;
    f.turnLimit = s.turnLimit;
    f.wellsToWin = s.wellsToWin;
    f.winner = s.result ? (s.result.winner === null ? DRAW : s.result.winner) : NO_RESULT;
    return f;
  }

  /** Owner of a cell under the official rules, or -1. */
  owner(c: number): number {
    if (!FIELD[c]) return -1;
    const a = this.b0[c];
    const d = this.b1[c];
    if (a > d) return 0;
    if (d > a) return 1;
    if (a > 0 && WELL[c]) return this.last[c];
    return -1;
  }

  /** Removes cell `c`'s current owner from the square/well counters. */
  private unown(c: number): void {
    const o = this.owner(c);
    if (o >= 0) {
      this.sq[o]--;
      if (WELL[c]) this.wells[o]--;
    }
  }

  /** Adds cell `c`'s current owner to the square/well counters. */
  private own(c: number): void {
    const o = this.owner(c);
    if (o >= 0) {
      this.sq[o]++;
      if (WELL[c]) this.wells[o]++;
    }
  }

  /** Changes player `p`'s bead count on `c` by `delta`, keeping all counters in sync. */
  private addBeads(c: number, p: number, delta: number): void {
    if (delta === 0) return;
    const field = FIELD[c];
    if (field) this.unown(c);
    const nb = p === 0 ? this.nb0 : this.nb1;
    if (p === 0) this.b0[c] += delta;
    else this.b1[c] += delta;
    const base = c * 8;
    for (let i = 0; i < 8; i++) {
      const n = FIELD_NB[base + i];
      if (n < 0) break;
      nb[n] += delta;
    }
    if (field) this.own(c);
  }

  /** True if player `p` has at least one legal sow. */
  hasSow(p: number): boolean {
    const b = p === 0 ? this.b0 : this.b1;
    for (let c = 0; c < CELL_COUNT; c++) {
      const k = b[c];
      if (k === 0) continue;
      const base = c * 8;
      for (let d = 0; d < 8; d++) if (MAX_STEPS[base + d] >= k) return true;
    }
    return false;
  }

  /**
   * Appends every legal sow code of player `p` to `out` starting at `n`,
   * prefixed with `prefix` (the placement bits), and returns the new length.
   */
  private pushSows(p: number, out: Int32Array, n: number, prefix: number): number {
    const b = p === 0 ? this.b0 : this.b1;
    for (let c = 0; c < CELL_COUNT; c++) {
      const k = b[c];
      if (k === 0) continue;
      const base = c * 8;
      for (let d = 0; d < 8; d++) if (MAX_STEPS[base + d] >= k) out[n++] = prefix | (base + d);
    }
    return n;
  }

  /**
   * Writes every legal full turn of the player to move into `out` and returns
   * how many there are. In the place phase that is every (ring cell, sow)
   * pair; in the sow phase only sows (or a single PASS if none exist).
   */
  genTurns(out: Int32Array): number {
    const me = this.toMove;
    let n = 0;
    if (this.phase === PH_PLACE) {
      for (let i = 0; i < RING.length; i++) {
        const cell = RING[i];
        // Temporarily place so the sow list sees the new bead.
        if (me === 0) this.b0[cell]++;
        else this.b1[cell]++;
        n = this.pushSows(me, out, n, (cell + 1) << 10);
        if (me === 0) this.b0[cell]--;
        else this.b1[cell]--;
      }
      return n;
    }
    if (this.phase === PH_SOW) {
      n = this.pushSows(me, out, 0, 0);
      if (n === 0) out[n++] = PASS_SOW;
    }
    return n;
  }

  /** Applies a full turn (assumed legal) in place; undo with undoTurn(code). */
  applyTurn(code: number): void {
    this.applied++;
    const me = this.toMove;
    const us = this.usp;
    this.undoStack[us] = me;
    this.undoStack[us + 1] = this.phase;
    this.undoStack[us + 2] = this.turnsPlayed;
    this.undoStack[us + 3] = this.winner;
    this.usp = us + 5;
    const place = (code >> 10) - 1;
    if (place >= 0) {
      this.addBeads(place, me, 1);
      this.supply[me]--;
    }
    const sow = code & 1023;
    let k = 0;
    if (sow !== PASS_SOW) {
      const from = sow >> 3;
      const step = DIR_STEP[sow & 7];
      const b = me === 0 ? this.b0 : this.b1;
      k = b[from];
      this.addBeads(from, me, -k);
      let c = from;
      for (let i = 0; i < k; i++) {
        c += step;
        this.lastStack[this.lsp++] = this.last[c];
        if (FIELD[c]) {
          this.unown(c);
          this.last[c] = me;
          this.addBeadsRaw(c, me);
          this.own(c);
        } else {
          this.last[c] = me;
          this.addBeadsRaw(c, me);
        }
      }
    }
    this.undoStack[us + 4] = k;
    this.endTurn();
  }

  /** Adds one bead of player `p` on `c` WITHOUT touching ownership counters (caller handles them). */
  private addBeadsRaw(c: number, p: number): void {
    const nb = p === 0 ? this.nb0 : this.nb1;
    if (p === 0) this.b0[c]++;
    else this.b1[c]++;
    const base = c * 8;
    for (let i = 0; i < 8; i++) {
      const n = FIELD_NB[base + i];
      if (n < 0) break;
      nb[n]++;
    }
  }

  /** Removes one bead of player `p` from `c` WITHOUT touching ownership counters. */
  private removeBeadRaw(c: number, p: number): void {
    const nb = p === 0 ? this.nb0 : this.nb1;
    if (p === 0) this.b0[c]--;
    else this.b1[c]--;
    const base = c * 8;
    for (let i = 0; i < 8; i++) {
      const n = FIELD_NB[base + i];
      if (n < 0) break;
      nb[n]--;
    }
  }

  /** Reverts the most recent applyTurn(code). */
  undoTurn(code: number): void {
    const us = this.usp - 5;
    this.usp = us;
    const me = this.undoStack[us] as Player;
    this.toMove = me;
    this.phase = this.undoStack[us + 1];
    this.turnsPlayed = this.undoStack[us + 2];
    this.winner = this.undoStack[us + 3];
    const k = this.undoStack[us + 4];
    const sow = code & 1023;
    if (sow !== PASS_SOW) {
      const from = sow >> 3;
      const step = DIR_STEP[sow & 7];
      let c = from + step * k;
      for (let i = 0; i < k; i++) {
        const prev = this.lastStack[--this.lsp];
        if (FIELD[c]) {
          this.unown(c);
          this.removeBeadRaw(c, me);
          this.last[c] = prev;
          this.own(c);
        } else {
          this.removeBeadRaw(c, me);
          this.last[c] = prev;
        }
        c -= step;
      }
      this.addBeads(from, me, k);
    }
    const place = (code >> 10) - 1;
    if (place >= 0) {
      this.addBeads(place, me, -1);
      this.supply[me]++;
    }
  }

  /** Mirrors core endTurn: wells win for the mover, turn limit, hand-over, skip if no sow. */
  private endTurn(): void {
    for (;;) {
      const me = this.toMove;
      this.turnsPlayed++;
      if (this.wells[me] >= this.wellsToWin) {
        this.winner = me;
        this.phase = PH_OVER;
        return;
      }
      if (this.turnsPlayed >= this.turnLimit) {
        this.winner = this.fallbackWinner();
        this.phase = PH_OVER;
        return;
      }
      const nxt = (1 - me) as Player;
      this.toMove = nxt;
      this.phase = this.supply[nxt] > 0 ? PH_PLACE : PH_SOW;
      if (this.phase === PH_SOW && !this.hasSow(nxt)) continue;
      return;
    }
  }

  /** Fallback result at the turn limit: squares, then beads on own squares, else DRAW. */
  fallbackWinner(): number {
    if (this.sq[0] !== this.sq[1]) return this.sq[0] > this.sq[1] ? 0 : 1;
    let t0 = 0;
    let t1 = 0;
    for (let c = 0; c < CELL_COUNT; c++) {
      const o = this.owner(c);
      if (o === 0) t0 += this.b0[c];
      else if (o === 1) t1 += this.b1[c];
    }
    if (t0 !== t1) return t0 > t1 ? 0 : 1;
    return DRAW;
  }
}
