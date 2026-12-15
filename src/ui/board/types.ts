/**
 * The contract between the game controller and any board renderer.
 *
 * Two renderers implement it: the flat SVG board (board/svg/BoardView) and the
 * Three.js board (board/three/Board3D). BoardSwitcher also implements it and
 * forwards every call to whichever of the two is showing. The controller only
 * ever talks to this interface, so the rules, AI and turn flow do not know or
 * care how the board is drawn.
 */
import type { Cell, GameState, Player, SowMove } from '../../core';

/** Callbacks a board raises on user input; the controller decides what they mean. */
export interface BoardHandlers {
  /** A grid cell was clicked or tapped. */
  onCellClick(cell: Cell): void;
  /** A direction arrow (index into DIRECTIONS) was clicked or tapped. */
  onArrowClick(dir: number, pointerType: string): void;
  /** The pointer entered (dir) or left (null) a direction arrow. */
  onArrowHover(dir: number | null): void;
  /** Somewhere that is neither a cell nor an arrow was clicked. */
  onBackgroundClick(): void;
}

/** One of the eight arrows drawn around a selected cell. */
export interface ArrowSpec {
  dir: number;
  enabled: boolean;
}

/** Everything drawn on top of the position: highlights, selection, arrows, previews. */
export interface OverlaySpec {
  /** Cells the mover may click right now (gold rings). */
  targets: readonly Cell[];
  /** The cell chosen to sow from, if any. */
  selected: Cell | null;
  /** Arrows around the selected cell. */
  arrows: readonly ArrowSpec[];
  /** Ghost beads for a previewed sow. */
  ghost: { path: readonly Cell[]; player: Player; dir: number } | null;
  /** The previous turn's placement and sow, drawn faintly for orientation. */
  lastPlace: Cell | null;
  lastSow: { from: Cell; path: readonly Cell[] } | null;
}

/** An overlay with nothing on it. */
export const EMPTY_OVERLAY: OverlaySpec = {
  targets: [], selected: null, arrows: [], ghost: null, lastPlace: null, lastSow: null,
};

/** Returns true once the move being animated has been superseded (New game, Undo...). */
export type StaleCheck = () => boolean;

/** What every board renderer can do. All drawing is driven by the controller. */
export interface BoardRenderer {
  /** Draws the beads and ownership marks for `state`. */
  renderPosition(state: GameState): void;
  /** Draws highlights, the selection, arrows, the sow preview and last-move marks. */
  renderOverlay(spec: OverlaySpec): void;
  /**
   * Animates a sow from `prev` (the state before the move). Resolves when the
   * animation ends, or early once `isStale()` turns true.
   */
  animateSow(prev: GameState, move: SowMove, isStale: StaleCheck): Promise<void>;
  /** Animates the bead `player` just placed on ring cell `cell`; `next` is the state after it. */
  animatePlace(next: GameState, cell: Cell, player: Player, isStale: StaleCheck): Promise<void>;
}
