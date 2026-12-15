/**
 * Turn-level game-tree search for the Five Wells computer opponent.
 *
 * A Five Wells turn is two half-moves (place a bead on the ring, then sow), but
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
import { makeRng, randomSeed, type Rng } from './rng';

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
}

/** The three difficulty levels. */
export const LEVELS: Record<AiLevel, LevelConfig> = {
  easy: { maxDepth: 1, beams: [0], timeMs: 1500, noise: 1500, blunderRate: 0.15, threats: false },
  medium: { maxDepth: 2, beams: [16], timeMs: 1500, noise: 0, blunderRate: 0, threats: true },
  hard: { maxDepth: 6, beams: [14, 8, 6, 5], timeMs: 1500, noise: 0, blunderRate: 0, threats: true },
};

/** Optional knobs for a search call. */
export interface SearchOptions {
  /** Seed for the RNG (tie ordering, easy-level noise). Random if omitted. */
  seed?: number;
  /** Override the level's time budget (ms). */
  timeMs?: number;
  /** Override the level's maximum depth (full turns). */
  maxDepth?: number;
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

/** Thrown inside the search when the time budget is exhausted. */
class Timeout extends Error {}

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

  /** Creates a searcher over board `f` with the given level settings. */
  constructor(private readonly f: FastBoard, private readonly cfg: LevelConfig, private readonly rng: Rng) {}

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
      const s = evaluate(f, me, this.cfg.threats);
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
   */
  private negamax(ply: number, depth: number, alpha: number, beta: number): number {
    const f = this.f;
    const me = f.toMove;
    if (depth <= 1) {
      this.buffers(ply);
      const moves = this.moves[ply];
      const n = f.genTurns(moves);
      let best = -Infinity;
      for (let i = 0; i < n; i++) {
        const code = moves[i];
        f.applyTurn(code);
        const s = evaluate(f, me, this.cfg.threats);
        f.undoTurn(code);
        this.tick();
        if (s > best) {
          best = s;
          if (best >= beta) return best;
        }
      }
      return best;
    }
    const n = this.expand(ply, false);
    if (n < 0) return this.scores[ply][-1 - n];
    return this.searchChildren(ply, depth, n, alpha, beta).score;
  }

  /**
   * Searches the beamed children of an expanded node (plus rescue widening)
   * and returns the best score and the index (into moves[ply]) achieving it.
   */
  private searchChildren(
    ply: number, depth: number, n: number, alpha: number, beta: number,
  ): { score: number; index: number } {
    const f = this.f;
    const me = f.toMove;
    const moves = this.moves[ply];
    const order = this.order[ply];
    const k = this.beam(ply) > 0 ? Math.min(this.beam(ply), n) : n;
    let best = -Infinity;
    let bestIdx = order[0];
    for (let j = 0; j < k; j++) {
      const idx = order[j];
      const code = moves[idx];
      f.applyTurn(code);
      let s: number;
      try {
        s = f.winner !== NO_RESULT ? terminalScore(f, me)
          : -this.negamax(ply + 1, depth - 1, -beta, -Math.max(alpha, best));
      } finally {
        f.undoTurn(code);
      }
      if (s > best) {
        best = s;
        bestIdx = idx;
        if (best >= beta) return { score: best, index: bestIdx };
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
          if (best > -WIN_THRESHOLD) break;
        }
      }
    }
    return { score: best, index: bestIdx };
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
  const cfg = LEVELS[level];
  const f = FastBoard.fromState(state);
  if (f.phase === PH_OVER) throw new Error('planTurn: the game is over');
  const rng = makeRng(opts.seed ?? randomSeed());
  const searcher = new Searcher(f, cfg, rng);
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
