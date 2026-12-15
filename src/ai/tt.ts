/**
 * Transposition table for the AI search: a fixed-size, typed-array hash map
 * from a position's 64-bit Zobrist key (FastBoard.keyLo / keyHi) to what an
 * earlier search learned about it: a score, whether that score is exact or
 * only a bound, the depth and beam slot it was searched with, and the best
 * turn found.
 *
 * Layout: one slot per index (index = low key bits & mask), structure-of-
 * arrays so nothing is allocated per entry. Both key halves are stored and
 * compared, so a false hit needs a full 64-bit collision.
 *
 * Replacement: a slot is overwritten when it is empty, holds the same
 * position, was written by an older search (generation), or holds a result
 * of no greater depth. Deep, expensive results from the current search
 * therefore survive shallow ones.
 */

/** The stored score is the exact value of the position. */
export const TT_EXACT = 1;
/** The stored score is a lower bound (the search failed high: score >= beta). */
export const TT_LOWER = 2;
/** The stored score is an upper bound (the search failed low: score <= alpha). */
export const TT_UPPER = 3;

/** Default number of slots (2^16, about 1.6 MB); a hard search stores a few thousand nodes. */
export const TT_DEFAULT_BITS = 16;

/** Fixed-size transposition table backed by typed arrays. */
export class TranspositionTable {
  /** Number of slots (a power of two). */
  readonly size: number;
  private readonly mask: number;
  /** Stored key halves per slot. */
  private readonly keyLo: Int32Array;
  private readonly keyHi: Int32Array;
  /** Stored score per slot. */
  readonly score: Float64Array;
  /** Best turn code per slot, or -1. */
  readonly best: Int32Array;
  /** Remaining search depth (full turns) the score was computed with; 0 = empty slot. */
  readonly depth: Uint8Array;
  /** Beam slot (canonical ply) the score was computed with; see Searcher.beamSlot. */
  readonly slot: Uint8Array;
  /** TT_EXACT / TT_LOWER / TT_UPPER per slot. */
  readonly flag: Uint8Array;
  /** Search generation that wrote the slot. */
  private readonly gen: Uint8Array;
  /** Current search generation (wraps at 256). */
  private generation = 1;

  /** Allocates a table with 2^bits slots. */
  constructor(bits = TT_DEFAULT_BITS) {
    this.size = 1 << bits;
    this.mask = this.size - 1;
    this.keyLo = new Int32Array(this.size);
    this.keyHi = new Int32Array(this.size);
    this.score = new Float64Array(this.size);
    this.best = new Int32Array(this.size).fill(-1);
    this.depth = new Uint8Array(this.size);
    this.slot = new Uint8Array(this.size);
    this.flag = new Uint8Array(this.size);
    this.gen = new Uint8Array(this.size);
  }

  /**
   * Marks the start of a new search. Entries from earlier searches stay
   * readable (their keys still identify positions exactly) but become the
   * first to be replaced.
   */
  newSearch(): void {
    this.generation = (this.generation + 1) & 255 || 1;
  }

  /** Empties the table (e.g. on a new game). */
  clear(): void {
    this.depth.fill(0);
    this.best.fill(-1);
    this.generation = 1;
  }

  /** Returns the slot holding the position with key (lo, hi), or -1 if it is not stored. */
  probe(lo: number, hi: number): number {
    const i = lo & this.mask;
    return this.depth[i] !== 0 && this.keyLo[i] === lo && this.keyHi[i] === hi ? i : -1;
  }

  /**
   * Stores a search result for the position with key (lo, hi), subject to
   * the replacement rule described at the top of the file. `depth` must be
   * at least 1.
   */
  store(lo: number, hi: number, depth: number, slot: number, flag: number, score: number, best: number): void {
    const i = lo & this.mask;
    const same = this.keyLo[i] === lo && this.keyHi[i] === hi;
    if (this.depth[i] !== 0 && !same && this.gen[i] === this.generation && this.depth[i] > depth) return;
    // Keep a known best turn if this (e.g. leaf) result has none.
    if (best < 0 && same) best = this.best[i];
    this.keyLo[i] = lo;
    this.keyHi[i] = hi;
    this.score[i] = score;
    this.best[i] = best;
    this.depth[i] = depth;
    this.slot[i] = slot;
    this.flag[i] = flag;
    this.gen[i] = this.generation;
  }
}
