/**
 * Turn flow and history for the browser game. Holds the current immutable
 * GameState, the list of turn-start states used for undo, the move log, the
 * sow selection / preview, and runs the computer's turns. It translates
 * BoardView and Panel events into rules-engine calls and redraws both.
 */
import {
  DIRECTIONS, RING_CELLS, applyMove, isLegal, isRing, legalMoves, legalSows, newGame, opponent, sowPath,
  type Cell, type GameState, type Move, type SowMove,
} from '../core';
import { requestAiMove } from '../ai/client';
import { BoardSwitcher } from './board/BoardSwitcher';
import { EMPTY_OVERLAY, type ArrowSpec, type OverlaySpec } from './board/types';
import { sleep } from './dom';
import { EndBanner } from './EndBanner';
import { formatPass, formatSow, formatTurn, resultText } from './notation';
import { Panel } from './Panel';
import { DEFAULT_SETTINGS, isComputer, type Settings } from './settings';

/** One completed turn, as recorded for the log and the last-move marks. */
interface TurnRecord {
  lines: string[];
  place: Cell | null;
  from: Cell;
  path: Cell[];
}

/** Where the controller mounts its views. */
export interface ControllerHosts {
  /** The square board area (both renderers and the end banner live here). */
  board: HTMLElement;
  /** Where the 3D / Simple switch and camera button go. */
  boardTools: HTMLElement;
  panel: HTMLElement;
}

/** Minimum time the computer appears to think before moving, so moves are followable. */
const AI_MIN_DELAY_MS = 380;

/** localStorage key for remembering the chosen mode. */
const SETTINGS_KEY = 'five-wells.settings';

/** Coordinates the board, panel, rules engine and AI for one browser session. */
export class GameController {
  private readonly view: BoardSwitcher;
  private readonly panel: Panel;
  private readonly banner: EndBanner;
  private settings: Settings = loadSettings();

  private state: GameState = newGame();
  /** State at the start of every turn played so far; the last one may equal `state`. */
  private turnStarts: GameState[] = [this.state];
  /** One record per completed turn; records[i] leads from turnStarts[i] to turnStarts[i + 1]. */
  private records: TurnRecord[] = [];
  /** Log lines handed to the panel; replaced (never mutated) whenever records change. */
  private logLines: string[][] = [];
  /** Ring cell the current player placed on this turn, for the log. */
  private placedThisTurn: Cell | null = null;

  private selected: Cell | null = null;
  private preview: number | null = null;

  /** True while an animation or computer turn owns the board. */
  private busy = false;
  /** True while the computer loop is running. */
  private aiRunning = false;
  /** True while waiting for the AI's reply. */
  private aiThinking = false;
  /** Bumped by New game / Undo / mode changes so in-flight async work knows it is stale. */
  private epoch = 0;

  /** Creates the views inside `hosts`, wires events and draws the opening position. */
  constructor(hosts: ControllerHosts) {
    this.view = new BoardSwitcher(hosts.board, {
      onCellClick: (cell) => this.onCellClick(cell),
      onArrowClick: (dir, pointerType) => this.onArrowClick(dir, pointerType),
      onArrowHover: (dir) => this.onArrowHover(dir),
      onBackgroundClick: () => this.clearSelection(),
    }, hosts.boardTools);
    this.banner = new EndBanner(hosts.board, () => this.newGame());
    this.panel = new Panel(hosts.panel, {
      onNewGame: () => this.newGame(),
      onUndo: () => this.undo(),
      onSettingsChange: (s) => this.changeSettings(s),
    });
    window.addEventListener('keydown', (e) => this.onKey(e));
    this.renderAll();
    void this.maybeRunAi();
  }

  // ---------------------------------------------------------------- queries

  /** True if a human may act on the board right now. */
  private get interactive(): boolean {
    return !this.busy && this.state.phase !== 'over' && !isComputer(this.settings, this.state.toMove);
  }

  /** Cells the mover can sow from in the current state. */
  private sowOrigins(): Cell[] {
    return [...new Set(legalSows(this.state).map((m) => m.from))];
  }

  /**
   * Index in turnStarts that Undo would return to, or -1. Hot seat: the start
   * of the current turn (if mid-turn) or of the previous turn. Versus the
   * computer: the latest earlier turn start where the human was to move.
   */
  private undoTarget(): number {
    const last = this.turnStarts.length - 1;
    const atTurnStart = this.state === this.turnStarts[last];
    for (let j = atTurnStart ? last - 1 : last; j >= 0; j--) {
      if (this.settings.mode === 'hotseat' || this.turnStarts[j].toMove === this.settings.humanSide) return j;
    }
    return -1;
  }

  /** Builds the overlay for the current state, selection and preview. */
  private overlay(): OverlaySpec {
    const lastRec = this.records[this.records.length - 1];
    const base: OverlaySpec = {
      ...EMPTY_OVERLAY,
      lastPlace: this.placedThisTurn === null ? lastRec?.place ?? null : null,
      lastSow: lastRec ? { from: lastRec.from, path: lastRec.path } : null,
    };
    if (!this.interactive) return base;
    if (this.state.phase === 'place') return { ...base, targets: RING_CELLS };

    const origins = this.sowOrigins();
    if (this.selected === null) return { ...base, targets: origins };
    const from = this.selected;
    const legal = legalSows(this.state).filter((m) => m.from === from);
    const arrows: ArrowSpec[] = DIRECTIONS.map((d, dir) => ({
      dir,
      enabled: legal.some((m) => m.dir[0] === d[0] && m.dir[1] === d[1]),
    }));
    let ghost: OverlaySpec['ghost'] = null;
    if (this.preview !== null && arrows[this.preview].enabled) {
      const path = sowPath(from, DIRECTIONS[this.preview], this.state.beads[from][this.state.toMove]) ?? [];
      ghost = { path, player: this.state.toMove, dir: this.preview };
    }
    return { ...base, targets: origins.filter((c) => c !== from), selected: from, arrows, ghost };
  }

  // ---------------------------------------------------------------- rendering

  /** Redraws the position, the overlay and the side panel. */
  private renderAll(): void {
    this.view.renderPosition(this.state);
    this.view.renderOverlay(this.overlay());
    this.renderPanel();
  }

  /** Redraws only the side panel. */
  private renderPanel(): void {
    this.panel.render({
      state: this.state,
      settings: this.settings,
      log: this.logLines,
      canUndo: this.undoTarget() >= 0,
      aiThinking: this.aiThinking,
    });
  }

  // ---------------------------------------------------------------- board input

  /** Handles a click on a cell: place, select/deselect a sow origin, or clear the selection. */
  private onCellClick(cell: Cell): void {
    if (!this.interactive) return;
    if (this.state.phase === 'place') {
      if (isRing(cell)) void this.humanMove({ kind: 'place', cell });
      return;
    }
    if (this.selected === cell || !this.sowOrigins().includes(cell)) {
      this.clearSelection();
      return;
    }
    this.selected = cell;
    this.preview = null;
    this.view.renderOverlay(this.overlay());
  }

  /** Handles an arrow click: commits the sow (touch: the first tap only previews it). */
  private onArrowClick(dir: number, pointerType: string): void {
    if (!this.interactive || this.selected === null) return;
    if (pointerType === 'touch' && this.preview !== dir) {
      this.preview = dir;
      this.view.renderOverlay(this.overlay());
      return;
    }
    void this.humanMove({ kind: 'sow', from: this.selected, dir: DIRECTIONS[dir] });
  }

  /** Shows or hides the ghost preview for the hovered arrow. */
  private onArrowHover(dir: number | null): void {
    if (!this.interactive || this.preview === dir) return;
    this.preview = dir;
    this.view.renderOverlay(this.overlay());
  }

  /** Drops any sow selection and preview. */
  private clearSelection(): void {
    if (this.selected === null && this.preview === null) return;
    this.selected = null;
    this.preview = null;
    this.view.renderOverlay(this.overlay());
  }

  /** Keyboard shortcuts: Escape deselects, Ctrl/Cmd+Z undoes. */
  private onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') this.clearSelection();
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      this.undo();
    }
  }

  // ---------------------------------------------------------------- moves

  /** Plays a human half-move, then lets the computer respond if it is its turn. */
  private async humanMove(move: Move): Promise<void> {
    if (!isLegal(this.state, move)) return;
    const done = await this.play(move);
    if (!done) return;
    this.busy = false;
    this.renderAll();
    void this.maybeRunAi();
  }

  /**
   * Animates and commits one half-move. Leaves `busy` set; returns false if
   * the move went stale (New game / Undo) before it was committed.
   */
  private async play(move: Move): Promise<boolean> {
    const token = this.epoch;
    /** True once New game / Undo / a seat change has superseded this move. */
    const isStale = (): boolean => token !== this.epoch;
    const prev = this.state;
    const next = applyMove(prev, move);
    this.busy = true;
    this.selected = null;
    this.preview = null;
    if (move.kind === 'place') await this.view.animatePlace(next, move.cell, prev.toMove, isStale);
    else await this.view.animateSow(prev, move, isStale);
    if (isStale()) return false;
    this.commit(prev, move, next);
    return true;
  }

  /** Records a finished half-move: new state, log line, turn-start history, end banner. */
  private commit(prev: GameState, move: Move, next: GameState): void {
    this.state = next;
    if (move.kind === 'place') {
      this.placedThisTurn = move.cell;
      return;
    }
    this.records = [...this.records, this.recordTurn(prev, move, next)];
    this.logLines = this.records.map((r) => r.lines);
    this.turnStarts = [...this.turnStarts, next];
    this.placedThisTurn = null;
    if (next.result && !prev.result) {
      const text = resultText(next);
      this.banner.show(text.title, text.detail);
    }
  }

  /** Builds the log record for a turn ending with `move`, including any forced passes after it. */
  private recordTurn(prev: GameState, move: SowMove, next: GameState): TurnRecord {
    const me = prev.toMove;
    const count = prev.beads[move.from][me];
    const lines = [formatTurn(prev.turnsPlayed + 1, me, this.placedThisTurn, formatSow(move, count))];
    const skips = next.turnsPlayed - prev.turnsPlayed - 1;
    for (let i = 0; i < skips; i++) {
      lines.push(formatPass(prev.turnsPlayed + 2 + i, i % 2 === 0 ? opponent(me) : me));
    }
    return { lines, place: this.placedThisTurn, from: move.from, path: sowPath(move.from, move.dir, count) ?? [] };
  }

  // ---------------------------------------------------------------- computer

  /** True if the game is still on and the side to move is played by the computer. */
  private computerToMove(): boolean {
    return this.state.phase !== 'over' && isComputer(this.settings, this.state.toMove);
  }

  /** Runs computer half-moves for as long as it is the computer's turn. */
  private async maybeRunAi(): Promise<void> {
    if (this.busy || this.aiRunning || !this.computerToMove()) return;
    const token = this.epoch;
    this.aiRunning = true;
    this.busy = true;
    while (token === this.epoch && this.computerToMove()) {
      this.aiThinking = true;
      this.renderAll();
      const asked = this.state;
      const [move] = await Promise.all([this.askAi(asked), sleep(AI_MIN_DELAY_MS)]);
      if (token !== this.epoch) return;
      this.aiThinking = false;
      this.renderPanel();
      if (!(await this.play(move))) return;
    }
    this.aiRunning = false;
    this.aiThinking = false;
    this.busy = false;
    this.renderAll();
  }

  /** Asks the AI for a move, falling back to the first legal move if it fails or misbehaves. */
  private async askAi(state: GameState): Promise<Move> {
    try {
      const move = await requestAiMove(state, this.settings.level);
      if (isLegal(state, move)) return move;
      console.error('AI returned an illegal move; using a fallback.', move);
    } catch (err) {
      console.error('AI request failed; using a fallback.', err);
    }
    return legalMoves(state)[0];
  }

  // ---------------------------------------------------------------- commands

  /** Cancels any in-flight animation or AI turn by invalidating the current epoch. */
  private cancelPending(): void {
    this.epoch++;
    this.busy = false;
    this.aiRunning = false;
    this.aiThinking = false;
    this.selected = null;
    this.preview = null;
  }

  /** Starts a fresh game with the current settings. */
  newGame(): void {
    this.cancelPending();
    this.state = newGame();
    this.turnStarts = [this.state];
    this.records = [];
    this.logLines = [];
    this.placedThisTurn = null;
    this.banner.hide();
    this.renderAll();
    void this.maybeRunAi();
  }

  /** Undoes back to the previous decision point (see undoTarget). */
  undo(): void {
    const j = this.undoTarget();
    if (j < 0) return;
    this.cancelPending();
    this.state = this.turnStarts[j];
    this.turnStarts = this.turnStarts.slice(0, j + 1);
    this.records = this.records.slice(0, j);
    this.logLines = this.records.map((r) => r.lines);
    this.placedThisTurn = null;
    this.banner.hide();
    this.renderAll();
    void this.maybeRunAi();
  }

  /**
   * Applies new settings. Changing who controls a side interrupts a running
   * computer turn; changing only the level takes effect on its next request.
   */
  private changeSettings(next: Settings): void {
    const seatsChanged = next.mode !== this.settings.mode || next.humanSide !== this.settings.humanSide;
    this.settings = next;
    saveSettings(next);
    if (seatsChanged && this.aiRunning) this.cancelPending();
    this.renderAll();
    void this.maybeRunAi();
  }
}

/** Reads saved settings from localStorage, falling back to the defaults. */
function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const s = JSON.parse(raw) as Partial<Settings>;
    return {
      mode: s.mode === 'hotseat' ? 'hotseat' : 'ai',
      humanSide: s.humanSide === 1 ? 1 : 0,
      level: s.level === 'easy' || s.level === 'hard' ? s.level : 'medium',
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Saves settings to localStorage (ignored if storage is unavailable). */
function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* storage may be disabled; settings then last for the session only */
  }
}
