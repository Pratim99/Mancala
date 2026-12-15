/**
 * The side panel: whose turn and which step, per-player supply / wells /
 * squares, the turn counter, buttons, mode selector, move log and the
 * collapsible "How to play" rules. Builds its DOM once and updates text and
 * classes on each render; user actions go out through PanelHandlers.
 */
import {
  PLAYER_NAMES, squaresOwned, wellsOwned, type GameState, type Player,
} from '../core';
import type { AiLevel } from '../ai/client';
import { clearChildren, htmlEl } from './dom';
import { stepText, turnCounter } from './notation';
import { isComputer, type GameMode, type Settings } from './settings';

/** Everything the panel needs to draw itself. */
export interface PanelModel {
  state: GameState;
  settings: Settings;
  /** One entry per completed turn; an entry may hold extra lines (passes). */
  log: readonly (readonly string[])[];
  canUndo: boolean;
  aiThinking: boolean;
}

/** Actions the panel can request. */
export interface PanelHandlers {
  onNewGame(): void;
  onUndo(): void;
  onSettingsChange(settings: Settings): void;
}

/** DOM handles for one player's score card. */
interface PlayerCard {
  root: HTMLElement;
  tag: HTMLElement;
  supply: HTMLElement;
  wells: HTMLElement;
  wellPips: HTMLElement[];
  squares: HTMLElement;
}

/** The rules summary shown inside the "How to play" disclosure. */
const RULES_HTML = `
  <p><strong>Goal.</strong> Own <strong>5 of the 8 wells</strong> (the felt-lined cups) at the end of your turn.</p>
  <p><strong>Board.</strong> An 8&times;8 field of cups, framed by a 36-cell <em>entry ring</em> of blue felt.
     Dark moves first; each player starts with 28 beads.</p>
  <p><strong>Each turn</strong></p>
  <ol>
    <li><strong>Place</strong> one bead from your supply on any ring cell (skipped once your supply is empty).</li>
    <li><strong>Sow</strong>: choose a cell holding at least one of your beads. Lift <em>all</em> your beads there
      (your opponent's stay) and drop one per cell in a straight line, in any of 8 directions.
      The whole line must fit on the board.</li>
  </ol>
  <p><strong>Ownership.</strong> A square belongs to whoever has strictly more beads on it.
     A tied well belongs to the last player who sowed onto it (shown by a dashed halo and an <em>=</em> mark).
     Ring cells never count.</p>
  <p><strong>Long games.</strong> After all 28 beads each are placed, 10 sow-only rounds follow. Then most squares wins,
     then most beads on your own squares; otherwise it is a draw.</p>
  <p><strong>Controls.</strong> Click a glowing cell. To sow, select a cell, hover an arrow to preview, click to commit
     (on touch: tap once to preview, again to commit). <kbd>Esc</kbd> deselects, <kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes.</p>
`;

/** Renders and updates the side panel inside a container element. */
export class Panel {
  private readonly statusDot: HTMLElement;
  private readonly statusText: HTMLElement;
  private readonly thinking: HTMLElement;
  private readonly turnMain: HTMLElement;
  private readonly turnSub: HTMLElement;
  private readonly cards: [PlayerCard, PlayerCard];
  private readonly undoBtn: HTMLButtonElement;
  private readonly modeButtons: Record<GameMode, HTMLButtonElement>;
  private readonly aiOptions: HTMLElement;
  private readonly sideSelect: HTMLSelectElement;
  private readonly levelSelect: HTMLSelectElement;
  private readonly logList: HTMLOListElement;
  private settings: Settings | null = null;
  private lastLog: PanelModel['log'] | null = null;

  /** Builds the panel's DOM inside `root` and hooks up its controls. */
  constructor(root: HTMLElement, private readonly handlers: PanelHandlers) {
    clearChildren(root);
    root.append(
      htmlEl('header', { class: 'panel-head' }, [
        htmlEl('h1', {}, ['Five Wells']),
        htmlEl('p', { class: 'tagline' }, ['Sow the line, hold the wells']),
      ]),
    );

    this.statusDot = htmlEl('span', { class: 'bead-icon' });
    this.statusText = htmlEl('span', { class: 'status-text' });
    this.thinking = htmlEl('span', { class: 'thinking', hidden: '' }, ['Computer is thinking', htmlEl('span', { class: 'dots' }, ['…'])]);
    this.turnMain = htmlEl('div', { class: 'turn-main' });
    this.turnSub = htmlEl('div', { class: 'turn-sub' });
    root.append(htmlEl('section', { class: 'card status-card', 'aria-live': 'polite' }, [
      htmlEl('div', { class: 'status-line' }, [this.statusDot, this.statusText]),
      this.thinking,
      htmlEl('div', { class: 'turn-counter' }, [this.turnMain, this.turnSub]),
    ]));

    this.cards = [this.buildPlayerCard(0), this.buildPlayerCard(1)];
    root.append(htmlEl('section', { class: 'players' }, [this.cards[0].root, this.cards[1].root]));

    const newBtn = htmlEl('button', { type: 'button', class: 'btn btn-gold' }, ['New game']);
    newBtn.addEventListener('click', () => this.handlers.onNewGame());
    this.undoBtn = htmlEl('button', { type: 'button', class: 'btn', title: 'Undo (Ctrl+Z)' }, ['Undo']);
    this.undoBtn.addEventListener('click', () => this.handlers.onUndo());
    root.append(htmlEl('div', { class: 'button-row' }, [newBtn, this.undoBtn]));

    this.modeButtons = {
      hotseat: this.buildModeButton('hotseat', '2 players'),
      ai: this.buildModeButton('ai', 'vs Computer'),
    };
    this.sideSelect = this.buildSelect('side', [['0', 'Dark (moves first)'], ['1', 'Light']]);
    this.levelSelect = this.buildSelect('level', [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']]);
    this.sideSelect.addEventListener('change', () => this.emitSettings({ humanSide: Number(this.sideSelect.value) as Player }));
    this.levelSelect.addEventListener('change', () => this.emitSettings({ level: this.levelSelect.value as AiLevel }));
    this.aiOptions = htmlEl('div', { class: 'ai-options' }, [
      htmlEl('label', {}, ['You play', this.sideSelect]),
      htmlEl('label', {}, ['Level', this.levelSelect]),
    ]);
    root.append(htmlEl('section', { class: 'card mode-card' }, [
      htmlEl('div', { class: 'segmented', role: 'group', 'aria-label': 'Game mode' }, [this.modeButtons.hotseat, this.modeButtons.ai]),
      this.aiOptions,
    ]));

    this.logList = htmlEl('ol', { class: 'log-list' });
    root.append(htmlEl('section', { class: 'card log-card' }, [
      htmlEl('h2', {}, ['Move log']),
      htmlEl('div', { class: 'log-scroll' }, [this.logList]),
    ]));

    const rules = htmlEl('div', { class: 'rules-body' });
    rules.innerHTML = RULES_HTML;
    root.append(htmlEl('details', { class: 'card rules-card' }, [htmlEl('summary', {}, ['How to play']), rules]));
  }

  /** Creates the score card for one player. */
  private buildPlayerCard(p: Player): PlayerCard {
    const tag = htmlEl('span', { class: 'player-tag' });
    const supply = htmlEl('span', { class: 'stat-value' });
    const wells = htmlEl('span', { class: 'stat-value' });
    const squares = htmlEl('span', { class: 'stat-value' });
    const wellPips = Array.from({ length: 5 }, () => htmlEl('span', { class: 'pip' }));
    const root = htmlEl('div', { class: `card player-card player-${p}` }, [
      htmlEl('div', { class: 'player-name' }, [htmlEl('span', { class: `bead-icon bead-${p}` }), PLAYER_NAMES[p], tag]),
      htmlEl('dl', { class: 'stats' }, [
        htmlEl('dt', {}, ['Supply']), htmlEl('dd', {}, [supply]),
        htmlEl('dt', {}, ['Wells']), htmlEl('dd', {}, [wells, htmlEl('span', { class: 'pips' }, wellPips)]),
        htmlEl('dt', {}, ['Squares']), htmlEl('dd', {}, [squares]),
      ]),
    ]);
    return { root, tag, supply, wells, wellPips, squares };
  }

  /** Creates one button of the hot-seat / vs-computer segmented control. */
  private buildModeButton(mode: GameMode, label: string): HTMLButtonElement {
    const btn = htmlEl('button', { type: 'button', class: 'seg' }, [label]);
    btn.addEventListener('click', () => this.emitSettings({ mode }));
    return btn;
  }

  /** Creates a <select> with the given [value, label] options. */
  private buildSelect(name: string, options: [string, string][]): HTMLSelectElement {
    const sel = htmlEl('select', { name });
    for (const [value, label] of options) sel.append(htmlEl('option', { value }, [label]));
    return sel;
  }

  /** Merges `patch` into the current settings and reports the result. */
  private emitSettings(patch: Partial<Settings>): void {
    if (!this.settings) return;
    this.handlers.onSettingsChange({ ...this.settings, ...patch });
  }

  /** Updates every part of the panel from `model`. */
  render(model: PanelModel): void {
    const { state, settings } = model;
    this.settings = settings;
    const over = state.phase === 'over';

    this.statusDot.className = `bead-icon bead-${state.toMove}`;
    this.statusDot.hidden = over;
    const computerMoving = !over && isComputer(settings, state.toMove);
    this.statusText.textContent = computerMoving
      ? `${PLAYER_NAMES[state.toMove]} (computer) — ${state.phase === 'place' ? 'placing' : 'sowing'}`
      : stepText(state);
    this.thinking.hidden = !model.aiThinking;
    const counter = turnCounter(state);
    this.turnMain.textContent = counter.main;
    this.turnSub.textContent = counter.sub;

    for (const p of [0, 1] as const) {
      const card = this.cards[p];
      const owned = wellsOwned(state, p);
      card.root.classList.toggle('active', !over && state.toMove === p);
      card.tag.textContent = settings.mode === 'ai' ? (isComputer(settings, p) ? 'Computer' : 'You') : '';
      card.supply.textContent = String(state.supply[p]);
      card.wells.textContent = `${owned} / ${state.wellsToWin}`;
      card.wellPips.forEach((pip, i) => pip.classList.toggle('on', i < owned));
      card.squares.textContent = String(squaresOwned(state, p));
    }

    this.undoBtn.disabled = !model.canUndo;
    this.modeButtons.hotseat.classList.toggle('on', settings.mode === 'hotseat');
    this.modeButtons.ai.classList.toggle('on', settings.mode === 'ai');
    this.modeButtons.hotseat.setAttribute('aria-pressed', String(settings.mode === 'hotseat'));
    this.modeButtons.ai.setAttribute('aria-pressed', String(settings.mode === 'ai'));
    this.aiOptions.hidden = settings.mode !== 'ai';
    this.sideSelect.value = String(settings.humanSide);
    this.levelSelect.value = settings.level;

    this.renderLog(model.log);
  }

  /**
   * Rebuilds the move log when a new log array arrives (the controller never
   * mutates a log it has handed out) and scrolls to the newest entry.
   */
  private renderLog(log: PanelModel['log']): void {
    if (log === this.lastLog) return;
    this.lastLog = log;
    clearChildren(this.logList);
    if (log.length === 0) {
      this.logList.append(htmlEl('li', { class: 'log-empty' }, ['No moves yet.']));
    }
    for (const entry of log) {
      for (const line of entry) {
        const dark = / Dark: /.test(line);
        this.logList.append(htmlEl('li', { class: dark ? 'log-dark' : 'log-light' }, [line]));
      }
    }
    const scroller = this.logList.parentElement;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }
}
