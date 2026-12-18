/**
 * Turn-level game-tree search for the Sown computer opponent.
 *
 * A Sown turn is two half-moves (place a bead on the ring, then sow), but
 * the two halves only make sense together, so the AI plans a WHOLE TURN as one
 * unit: in the place phase it enumerates every (placement, sow) pair (~36 x
 * tens of sows), in the sow phase only sows.
 *
 * Design (negamax with alpha-beta over full turns, beam-pruned):
 *   - Every node first expands all of its turns and scores them with the
 *     static evaluation. An immediate win found here is returned at once, so
 *     the AI always takes a win in one.
 *   - Interior nodes then search only the best K turns (a per-ply "beam").
 *     Leaf nodes (depth 1) are full width, so a depth-2 search sees every
 *     opponent reply, including every immediate 5-well win.
 *   - "Rescue widening": if every beamed turn loses to an opponent win, the
 *     remaining turns are tried in order until one is found that does not
 *     allow an immediate opponent win. This guarantees blocking a threat even
 *     when the blocking turn looks poor statically.
 *   - Levels: easy = depth 1 (greedy) with random noise; medium = depth 2
 *     (own turn + full-width opponent reply) with a root beam of 16;
 *     hard = iterative deepening 2, 3, 4, ... with narrowing beams and a time
 *     budget (1.5 s by default); the deepest completed iteration is used.
 *     Hard scores positions with the self-play-trained evaluation
 *     (features.ts, training/README.md); easy and medium use the hand-tuned
 *     one (evaluate.ts). In 100 games at 1.5 s per turn the learned Hard
 *     beat the hand-tuned Hard 86-14.
 *
 * Killer turns (all levels that search deeper than 1): per ply the search
 * remembers the last two turns that caused a beta cutoff. A refutation
 * usually works in sibling positions too, so before an interior node pays
 * for a full expansion (statically scoring every turn) it tries the killer
 * and the transposition-table turn; if either already fails high the node
 * returns at once. Depth-1 leaves try them before their generated list, so
 * most leaves stop after one or two evaluations. Returning a lower bound
 * >= beta is all the parent's alpha-beta needs, so this is sound. This is
 * the biggest speed-up: about 4x fewer turns at the same depth.
 *
 * Transposition table (hard only, see tt.ts): every searched node is stored
 * under its Zobrist key with its score, bound type and best turn.
 *   - Move ordering: when a node is revisited (the next iterative-deepening
 *     iteration, a transposition, or the next AI request), its stored best
 *     turn is tried early, as described above.
 *   - Cutoffs: a stored score is reused directly only if it was computed with
 *     the same remaining depth AND the same beams below the node. Because the
 *     beam width depends on the ply, entries carry a "beam slot": the ply
 *     clamped to the last beam entry (every ply from there on uses the same
 *     beam) and 0 for depth-1 leaves (they are full width). With depth and
 *     slot equal, the stored subtree search is identical to the one we would
 *     run, so EXACT scores and LOWER/UPPER bounds that fall outside the
 *     current window are safe to return. Deeper entries are NOT substituted
 *     for shallower ones, since with beam pruning a deeper search is not
 *     guaranteed to see everything a shallower, wider one would.
 *   - Lifetime: one table per level lives for the whole worker. Keys cover
 *     the whole position (beads, well last-sowers, turn number, side to
 *     move), so old entries stay correct; newSearch() just makes them the
 *     first to be replaced.
 *   - Decided scores (wins/losses) depend only on the turn number, which is
 *     part of the key, so they can be stored without ply adjustment.
 * The win-in-one and threat-blocking guarantees are untouched: the root
 * still expands and scores every turn, and depth 2 still completes.
 *
 * The search runs on a private mutable FastBoard and never touches the
 * caller's GameState.
 */
import type { GameState, Move, PlaceMove, SowMove } from '../core';
import type { AiLevel } from './client';
import {
  FastBoard, MAX_TURNS, NO_RESULT, PH_OVER, turnToMoves,
} from './fastboard';
import { WIN_THRESHOLD, evaluate, terminalScore } from './evaluate';
import { learnedEvaluate } from './features';
import { makeRng, randomSeed, type Rng } from './rng';
import { TT_EXACT, TT_LOWER, TT_UPPER, TranspositionTable } from './tt';

/** Tunable parameters of one difficulty level. */
export interface LevelConfig {
  /** Maximum search depth in full turns. */
  maxDepth: number;
  /** Beam width per ply (index 0 = root); the last entry repeats deeper. */
  beams: readonly number[];
  /** Default time budget in ms; iterations beyond depth 2 stop when it runs out. */
  timeMs: number;
  /** Easy only: amplitude of uniform noise added to root scores. */
  noise: number;
  /** Easy only: chance of picking a random turn among the top few. */
  blunderRate: number;
  /** Whether the evaluation includes the side-to-move threat term. */
  threats: boolean;
  /** Whether the search uses a transposition table (only worthwhile from depth 3 up). */
  tt: boolean;
  /** Use the self-play-trained evaluation (features.ts) instead of the hand-tuned one. */
  learned: boolean;
}

/** The three difficulty levels. */
export const LEVELS: Record<AiLevel, LevelConfig> = {
  easy: { maxDepth: 1, beams: [0], timeMs: 1500, noise: 1500, blunderRate: 0.15, threats: false, tt: false, learned: false },
  medium: { maxDepth: 2, beams: [16], timeMs: 1500, noise: 0, blunderRate: 0, threats: true, tt: false, learned: false },
  hard: { maxDepth: 6, beams: [14, 8, 6, 5], timeMs: 1500, noise: 0, blunderRate: 0, threats: true, tt: true, learned: true },
};

/** Optional knobs for a search call. */
export interface SearchOptions {
  /** Seed for the RNG (tie ordering, easy-level noise). Random if omitted. */
  seed?: number;
  /** Override the level's time budget (ms). */
  timeMs?: number;
  /** Override the level's maximum depth (full turns). */
  maxDepth?: number;
  /** Override whether the transposition table is used (benchmarks, tests). */
  tt?: boolean;
  /** Override which evaluation is used (head-to-head matches, tests). */
  learned?: boolean;
}

/** The result of planning one full turn. */
export interface TurnPlan {
  /** The placement half (null in the sow phase). */
  place: PlaceMove | null;
  /** The sow half. */
  sow: SowMove;
  /** Search score from the mover's view (>= WIN_THRESHOLD means a forced win). */
  score: number;
  /** Deepest fully completed search depth, in full turns. */
  depth: number;
  /** Number of turns applied during the search. */
  nodes: number;
  /** Wall-clock milliseconds spent. */
  ms: number;
}

/** Turns a node searched before expanding (see Searcher.negamax), handed to searchChildren. */
interface PreSearched {
  /** Best score among them (-Infinity if none). */
  best: number;
  /** Turn code achieving `best`, or -1. */
  code: number;
  /** The pre-searched turn codes (-1 = unused). */
  skip0: number;
  skip1: number;
}

/** "Nothing was pre-searched." */
const NONE_PRESEARCHED: PreSearched = { best: -Infinity, code: -1, skip0: -1, skip1: -1 };

/** Thrown inside the search when the time budget is exhausted. */
class Timeout extends Error {}

/**
 * One transposition table per (level, evaluation) pair, created on first use
 * and kept between requests. The evaluation is part of the key because
 * stored scores are only meaningful to the evaluation that produced them.
 */
const tables = new Map<string, TranspositionTable>();

/** Returns the shared transposition table for a level and evaluation, creating it on first use. */
function tableFor(level: AiLevel, learned: boolean): TranspositionTable {
  const key = `${level}:${learned ? 'learned' : 'classic'}`;
  let t = tables.get(key);
  if (!t) {
    t = new TranspositionTable();
    tables.set(key, t);
  }
  return t;
}

/**
 * Empties every transposition table. Never needed for correctness (keys
 * identify positions exactly); used to free stale entries on a new game
 * and to make benchmarks and tests independent of earlier searches.
 */
export function clearSearchCache(): void {
  for (const t of tables.values()) t.clear();
}

/** Returns a monotonic time in milliseconds (performance.now when available). */
function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * One search run: owns the board copy, per-ply move/score buffers and the
 * time control.
 */
class Searcher {
  private readonly moves: Int32Array[] = [];
  private readonly scores: Float64Array[] = [];
  private readonly order: Int32Array[] = [];
  private deadline = Infinity;
  private abortable = false;
  /**
   * Killer turns: per ply, the last two turns that caused a beta cutoff at
   * that ply. A refutation often works in sibling positions too, so they are
   * tried first (when legal) before the full move list.
   */
  private readonly killers = new Int32Array(2 * 64).fill(-1);

  /**
   * Creates a searcher over board `f` with the given level settings and an
   * optional transposition table (null = search without one).
   */
  constructor(
    private readonly f: FastBoard,
    private readonly cfg: LevelConfig,
    private readonly rng: Rng,
    private readonly tt: TranspositionTable | null = null,
  ) {}

  /** Static score of the current position from player `me`'s view, with the level's evaluation. */
  private score(me: number): number {
    return this.cfg.learned ? learnedEvaluate(this.f, me) : evaluate(this.f, me, this.cfg.threats);
  }

  /** Lazily allocates the buffers used at search ply `ply`. */
  private buffers(ply: number): void {
    while (this.moves.length <= ply) {
      this.moves.push(new Int32Array(MAX_TURNS));
      this.scores.push(new Float64Array(MAX_TURNS));
      this.order.push(new Int32Array(MAX_TURNS));
    }
  }

  /** Beam width at a ply (0 = unlimited). */
  private beam(ply: number): number {
    const b = this.cfg.beams;
    return b[Math.min(ply, b.length - 1)];
  }

  /**
   * The "beam slot" of a node, stored with TT entries: depth-1 leaves are
   * full width (slot 0); otherwise the ply clamped to the last beam entry,
   * because every ply from there on uses the same beam width. Two nodes with
   * equal depth and slot search identical subtrees.
   */
  private beamSlot(ply: number, depth: number): number {
    return depth <= 1 ? 0 : Math.min(ply, this.cfg.beams.length - 1);
  }

  /** Throws Timeout every so often once the deadline has passed (only in abortable iterations). */
  private tick(): void {
    if (this.abortable && (this.f.applied & 255) === 0 && now() > this.deadline) throw new Timeout();
  }

  /**
   * Generates and statically scores all turns at `ply`, then sorts them best
   * first into order[ply]. Returns the turn count, or -1-index if a turn wins
   * immediately (so callers can take it at once).
   */
  private expand(ply: number, shuffle: boolean): number {
    this.buffers(ply);
    const f = this.f;
    const me = f.toMove;
    const moves = this.moves[ply];
    const scores = this.scores[ply];
    const order = this.order[ply];
    const n = f.genTurns(moves);
   
    for (let i = 0; i < n; i++) {
      const code = moves[i];
      f.applyTurn(code);
      const s = this.score(me);
      f.undoTurn(code);
      scores[i] = s;
      if (s >= WIN_THRESHOLD) return -1 - i;
      this.tick();
    }
    for (let i = 0; i < n; i++) order[i] = i;
    if (shuffle) {
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        const t = order[i];
        order[i] = order[j];
        order[j] = t;
      }
    }
    const sorted = Array.from(order.subarray(0, n)).sort((a, b) => scores[b] - scores[a]);
    order.set(sorted);
    return n;
  }

  /**
   * Negamax with alpha-beta over full turns. Returns the value of the
   * position for the player to move, searching `depth` turns ahead.
   * Consults and fills the transposition table when one is attached.
   */
  private negamax(ply: number, depth: number, alpha: number, beta: number): number {
    const f = this.f;
    const tt = this.tt;
    const alpha0 = alpha;
    const slot = this.beamSlot(ply, depth);
    let lo = 0;
    let hi = 0;
    let ttMove = -1;
    if (tt) {
      lo = f.keyLo();
      hi = f.keyHi();
      const e = tt.probe(lo, hi);
      if (e >= 0) {
        if (tt.depth[e] === depth && tt.slot[e] === slot) {
          const v = tt.score[e];
          const fl = tt.flag[e];
          if (fl === TT_EXACT || (fl === TT_LOWER && v >= beta) || (fl === TT_UPPER && v <= alpha)) return v;
        }
        if (tt.best[e] >= 0 && f.isPlausibleTurn(tt.best[e])) ttMove = tt.best[e];
      }
    }

    if (depth <= 1) {
      const r = this.leaf(ply, beta, ttMove);
      // A leaf only cuts on beta, so anything below beta is its exact value.
      if (tt) tt.store(lo, hi, 1, 0, r.score >= beta ? TT_LOWER : TT_EXACT, r.score, r.code);
      return r.score;
    }

    // Before paying for a full expansion, try the likeliest refutations: this
    // ply's killer turn, then the table's remembered best turn. A fail-high
    // on either ends the node at once (a lower bound >= beta is all the
    // parent needs).
    const killer = this.killers[2 * ply];
    const pre0 = killer >= 0 && f.isPlausibleTurn(killer) ? killer : -1;
    const pre1 = ttMove !== pre0 ? ttMove : -1;
    let best = -Infinity;
    let bestCode = -1;
    for (const code of [pre0, pre1]) {
      if (code < 0) continue;
      const s = this.child(ply, depth, code, Math.max(alpha, best), beta);
      if (s > best) {
        best = s;
        bestCode = code;
        if (best >= beta) {
          this.addKiller(ply, code);
          if (tt) tt.store(lo, hi, depth, slot, TT_LOWER, best, code);
          return best;
        }
      }
    }

    const n = this.expand(ply, false);
    if (n < 0) {
      const win = this.scores[ply][-1 - n];
      if (tt) tt.store(lo, hi, depth, slot, TT_EXACT, win, this.moves[ply][-1 - n]);
      return win;
    }
    const r = this.searchChildren(ply, depth, n, alpha, beta, { best, code: bestCode, skip0: pre0, skip1: pre1 });
    if (r.score >= beta) this.addKiller(ply, r.code);
    if (tt) {
      const flag = r.score >= beta ? TT_LOWER : r.score <= alpha0 ? TT_UPPER : TT_EXACT;
      tt.store(lo, hi, depth, slot, flag, r.score, r.code);
    }
    return r.score;
  }

  /** Records `code` as the newest killer turn at `ply` (keeping the previous one as second). */
  private addKiller(ply: number, code: number): void {
    const i = 2 * ply;
    if (this.killers[i] === code) return;
    this.killers[i + 1] = this.killers[i];
    this.killers[i] = code;
  }

  /**
   * Full-width depth-1 search: returns the best static score for the player
   * to move and the turn achieving it, stopping as soon as the score reaches
   * `beta`. Likely refutations (the ply's two killers, then the table's
   * remembered turn `first`) are tried before the generated list, which
   * makes the early stop far more frequent.
   */
  private leaf(ply: number, beta: number, first: number): { score: number; code: number } {
    const f = this.f;
    const me = f.toMove;
    let best = -Infinity;
    let bestCode = -1;
    const k0 = this.killers[2 * ply];
    const k1 = this.killers[2 * ply + 1];
    const tried0 = k0 >= 0 && f.isPlausibleTurn(k0) ? k0 : -1;
    const tried1 = k1 >= 0 && k1 !== k0 && f.isPlausibleTurn(k1) ? k1 : -1;
    const tried2 = first !== k0 && first !== k1 ? first : -1;
    for (const code of [tried0, tried1, tried2]) {
      if (code < 0) continue;
      f.applyTurn(code);
      const s = this.score(me);
      f.undoTurn(code);
      if (s > best) {
        best = s;
        bestCode = code;
        if (best >= beta) {
          this.addKiller(ply, code);
          return { score: best, code };
        }
      }
    }
    this.buffers(ply);
    const moves = this.moves[ply];
    const n = f.genTurns(moves);
    for (let i = 0; i < n; i++) {
      const code = moves[i];
      if (code === tried0 || code === tried1 || code === tried2) continue;
     
      f.applyTurn(code);
      const s = this.score(me);
      f.undoTurn(code);
      this.tick();
      if (s > best) {
        best = s;
        bestCode = code;
        if (best >= beta) {
          this.addKiller(ply, code);
          return { score: best, code };
        }
      }
    }
    return { score: best, code: bestCode };
  }

  /**
   * Applies turn `code`, scores the resulting position from the mover's view
   * (decisive score if the game ended, otherwise a negamax search of
   * `depth - 1` turns), and undoes the turn.
   */
  private child(ply: number, depth: number, code: number, alpha: number, beta: number): number {
    const f = this.f;
    const me = f.toMove;
    f.applyTurn(code);
    try {
      return f.winner !== NO_RESULT ? terminalScore(f, me) : -this.negamax(ply + 1, depth - 1, -beta, -alpha);
    } finally {
      f.undoTurn(code);
    }
  }

  /**
   * Searches the beamed children of an expanded node (plus rescue widening)
   * and returns the best score, the index (into moves[ply]) and the turn code
   * achieving it (index -1 if it was a pre-searched turn). `pre` describes
   * turns the caller already searched (killer / table move): they are not
   * searched again and their best result seeds the search.
   */
  private searchChildren(
    ply: number, depth: number, n: number, alpha: number, beta: number, pre: PreSearched = NONE_PRESEARCHED,
  ): { score: number; index: number; code: number } {
    const f = this.f;
    const me = f.toMove;
    const moves = this.moves[ply];
    const order = this.order[ply];
    const k = this.beam(ply) > 0 ? Math.min(this.beam(ply), n) : n;
    const { skip0, skip1 } = pre;
    let best = pre.best;
    let bestIdx = pre.code >= 0 ? -1 : order[0];
    let bestCode = pre.code >= 0 ? pre.code : moves[order[0]];
    for (let j = 0; j < k; j++) {
      const idx = order[j];
      const code = moves[idx];
      if (code === skip0 || code === skip1) continue;
      const s = this.child(ply, depth, code, Math.max(alpha, best), beta);
      if (s > best) {
        best = s;
        bestIdx = idx;
        bestCode = code;
        if (best >= beta) return { score: best, index: bestIdx, code: bestCode };
      }
    }
    if (best <= -WIN_THRESHOLD) {
      // Rescue widening: every beamed turn loses; find one that does not
      // allow an immediate opponent win. No line crosses more than two wells,
      // so an opponent holding fewer than wellsToWin - 2 wells cannot win at
      // once and needs no search. Gives up when the time budget is spent.
      for (let j = k; j < n; j++) {
        const idx = order[j];
        const code = moves[idx];
        if (code === skip0 || code === skip1) continue;
        if (j > k && now() > this.deadline) break; // a forced loss: do not burn the clock
        f.applyTurn(code);
        let s: number;
        try {
          if (f.winner !== NO_RESULT) s = terminalScore(f, me);
          else if (f.wells[1 - me] + 2 < f.wellsToWin) s = this.scores[ply][idx];
          else s = -this.negamax(ply + 1, 1, -Infinity, WIN_THRESHOLD);
        } finally {
          f.undoTurn(code);
        }
        if (s > best) {
          best = s;
          bestIdx = idx;
          bestCode = code;
          if (best > -WIN_THRESHOLD) break;
        }
      }
    }
    return { score: best, index: bestIdx, code: bestCode };
  }

  /** Runs the level's search from the root and returns the chosen turn code, score and depth. */
  run(timeMs: number, maxDepth: number): { code: number; score: number; depth: number } {
    const f = this.f;
    const start = now();
    this.deadline = start + timeMs;
    this.abortable = false;
    const n = this.expand(0, true);
    const moves = this.moves[0];
    if (n < 0) return { code: moves[-1 - n], score: this.scores[0][-1 - n], depth: 1 };
    const order = this.order[0];
    const scores = this.scores[0];

    if (maxDepth <= 1) {
      // Greedy (easy): static score plus noise, occasionally a random top-few pick.
      const cfg = this.cfg;
      if (cfg.blunderRate > 0 && this.rng() < cfg.blunderRate) {
        const pick = order[Math.floor(this.rng() * Math.min(8, n))];
        return { code: moves[pick], score: scores[pick], depth: 1 };
      }
      let best = -Infinity;
      let bestIdx = order[0];
      for (let j = 0; j < n; j++) {
        const i = order[j];
        const s = scores[i] + (this.rng() * 2 - 1) * cfg.noise;
        if (s > best) {
          best = s;
          bestIdx = i;
        }
      }
      return { code: moves[bestIdx], score: scores[bestIdx], depth: 1 };
    }

    let result = { code: moves[order[0]], score: scores[order[0]], depth: 1 };
    for (let depth = 2; depth <= maxDepth; depth++) {
      // Depth 2 always completes, so threats are always seen; deeper iterations may time out.
      this.abortable = depth > 2;
      try {
        const r = this.searchChildren(0, depth, n, -Infinity, Infinity);
        result = { code: moves[r.index], score: r.score, depth };
        // Put the best turn first so the next iteration searches it first.
        const pos = order.subarray(0, n).indexOf(r.index);
        if (pos > 0) {
          order.copyWithin(1, 0, pos);
          order[0] = r.index;
        }
      } catch (e) {
        if (e instanceof Timeout) break;
        throw e;
      }
      if (Math.abs(result.score) >= WIN_THRESHOLD) break;
      if (now() - start > timeMs * 0.4) break; // the next iteration would not finish
      if (f.turnsPlayed + depth >= f.turnLimit) break;
    }
    return result;
  }
}

/**
 * Plans a full turn (placement + sow, or just a sow in the sow phase) for
 * the player to move in `state` at the given level. Pure: `state` is not
 * modified.
 */
export function planTurn(state: GameState, level: AiLevel, opts: SearchOptions = {}): TurnPlan {
  if (state.result || state.phase === 'over') throw new Error('planTurn: the game is over');
  const start = now();
  const base = LEVELS[level];
  const cfg = opts.learned === undefined ? base : { ...base, learned: opts.learned };
  const f = FastBoard.fromState(state);
  if (f.phase === PH_OVER) throw new Error('planTurn: the game is over');
  const rng = makeRng(opts.seed ?? randomSeed());
  let tt: TranspositionTable | null = null;
  if (opts.tt ?? cfg.tt) {
    tt = tableFor(level, cfg.learned);
    tt.newSearch();
  }
  const searcher = new Searcher(f, cfg, rng, tt);
  const r = searcher.run(opts.timeMs ?? cfg.timeMs, opts.maxDepth ?? cfg.maxDepth);
  const { place, sow } = turnToMoves(r.code);
  if (!sow) throw new Error('planTurn: no legal sow available');
  return {
    place: state.phase === 'place' ? (place as PlaceMove) : null,
    sow: sow as SowMove,
    score: r.score,
    depth: r.depth,
    nodes: f.applied,
    ms: now() - start,
  };
}

/**
 * Convenience wrapper: returns the single half-move for the current phase
 * (the placement in the place phase, the sow in the sow phase).
 */
export function chooseMove(state: GameState, level: AiLevel, opts: SearchOptions = {}): Move {
  const plan = planTurn(state, level, opts);
  return state.phase === 'place' ? plan.place! : plan.sow;
}
