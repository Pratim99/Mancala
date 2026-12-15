/**
 * The side panel: whose turn and which step, per-player supply / wells /
 * squares, the turn counter, buttons, mode selector, move log and the
 * collapsible "How to play" rules. It also provides two empty slots, filled
 * by the online coordinator: the online card and the leaderboard. Builds its DOM once and updates text and
 * classes on each render; user actions go out through PanelHandlers.
 *
 * Styling is Tailwind utilities (palette in styles/main.css). Small Motion
 * animations mark changes: a captured well's pip pops, the status line
 * fades to its new text, and new log lines slide in.
 */
import {
  PLAYER_NAMES, squaresOwned, wellsOwned, type GameState, type Player,
} from '../core';
import type { AiLevel } from '../ai/client';
import { GAME_TAGLINE } from '../brand';
import { animateEl } from './board/motion';
import { createWordmark } from './Wordmark';
import { clearChildren, htmlEl } from './dom';
import { stepText, turnCounter } from './notation';
import type { OnlineSeat } from './online/OnlineCoordinator';
import { isComputer, type GameMode, type Settings } from './settings';

/** Everything the panel needs to draw itself. */
export interface PanelModel {
  state: GameState;
  settings: Settings;
  /** One entry per completed turn; an entry may hold extra lines (passes). */
  log: readonly (readonly string[])[];
  canUndo: boolean;
  aiThinking: boolean;
  /** The local player's seat in the online game on the board, or null when not playing online. */
  online: OnlineSeat | null;
}

/** Actions the panel can request. */
export interface PanelHandlers {
  onNewGame(): void;
  onUndo(): void;
  onSettingsChange(settings: Settings): void;
  /** The account button in the header was pressed (sign in, or open your online lobby). */
  onAccount(): void;
}

/** DOM handles for one player's score card. */
interface PlayerCard {
  root: HTMLElement;
  tag: HTMLElement;
  supply: HTMLElement;
  wells: HTMLElement;
  wellPips: HTMLElement[];
  squares: HTMLElement;
  /** Wells owned at the last render (-1 before the first), to animate changes. */
  owned: number;
}

/** The rules summary shown inside the "How to play" disclosure. */
const RULES_HTML = `
  <p><strong>Goal.</strong> Own <strong>5 of the 8 wells</strong> (the felt-lined cups) at the end of your turn.</p>
  <p><strong>Board.</strong> An 8&times;8 field of cups, framed by a 36-cell <em>entry ring</em> of blue felt.
     Dark moves first; each player starts with 28 beads.</p>
  <p><strong>Each turn</strong></p>
  <ol class="list-decimal pl-5">
    <li><strong>Place</strong> one bead from your supply on any ring cell (skipped once your supply is empty).</li>
    <li><strong>Sow</strong>: choose a cell holding at least one of your beads. Lift <em>all</em> your beads there
      (your opponent's stay) and drop one per cell in a straight line, in any of 8 directions.
      The whole line must fit on the board. (You may not place a bead where you then could not sow.)</li>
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
  private readonly localButtons: HTMLElement;
  /** Header button showing who is signed in ("Sign in to play online" when nobody is); null without online play. */
  private readonly accountBtn: HTMLButtonElement | null;
  /** Empty container the online coordinator fills with its card (hidden outside online mode). */
  readonly onlineHost: HTMLElement;
  /** Empty container the online coordinator fills with the leaderboard (hidden outside online mode). */
  readonly leaderboardHost: HTMLElement;
  private readonly modeButtons: Partial<Record<GameMode, HTMLButtonElement>>;
  private readonly aiOptions: HTMLElement;
  private readonly sideSelect: HTMLSelectElement;
  private readonly levelSelect: HTMLSelectElement;
  private readonly logList: HTMLOListElement;
  private settings: Settings | null = null;
  private lastLog: PanelModel['log'] | null = null;

  /**
   * Builds the panel's DOM inside `root` and hooks up its controls.
   * `onlineAvailable` adds the "Online" mode (only when this build has an online backend).
   */
  constructor(root: HTMLElement, private readonly handlers: PanelHandlers, onlineAvailable = false) {
    clearChildren(root);
    this.accountBtn = onlineAvailable
      ? htmlEl('button', { type: 'button', class: 'btn-ghost mx-auto mt-2 flex items-center gap-2 text-sm' })
      : null;
    this.accountBtn?.addEventListener('click', () => this.handlers.onAccount());
    this.setAccount(null);
    root.append(
      htmlEl('header', { class: 'flex flex-col pt-1 text-center' }, [
        htmlEl('h1', { class: 'm-0' }, [createWordmark()]),
        htmlEl('p', { class: 'mt-0.5 font-serif text-[0.95rem] italic tracking-wide text-ink-dim' }, [`❧ ${GAME_TAGLINE} ❧`]),
        ...(this.accountBtn ? [this.accountBtn] : []),
      ]),
    );

    this.statusDot = htmlEl('span', { class: 'inline-block size-[18px] flex-none rounded-full shadow-[0_2px_3px_rgb(0_0_0/0.55)]' });
    this.statusText = htmlEl('span', { class: 'leading-snug' });
    this.thinking = htmlEl('span', { class: 'mt-1.5 block animate-pulse text-sm italic text-gold-hi', hidden: '' }, ['Computer is thinking…']);
    this.turnMain = htmlEl('div', { class: 'font-serif tracking-wide text-gold-hi [font-variant:small-caps]' });
    this.turnSub = htmlEl('div', { class: 'text-right italic text-[#cdd6f5]' });
    root.append(htmlEl('section', {
      class: 'rounded-xl border border-dashed border-gold-hi/60 bg-gradient-to-b from-royal/70 to-royal-deep/90 px-4 py-3 shadow-card outline outline-1 outline-offset-[3px] outline-gold-hi/20',
      'aria-live': 'polite',
    }, [
      htmlEl('div', { class: 'flex items-center gap-2.5 text-[1.05rem]' }, [this.statusDot, this.statusText]),
      this.thinking,
      htmlEl('div', { class: 'mt-2.5 flex items-baseline justify-between gap-2 border-t border-gold-hi/25 pt-2 text-sm' }, [this.turnMain, this.turnSub]),
    ]));

    this.cards = [this.buildPlayerCard(0), this.buildPlayerCard(1)];
    root.append(htmlEl('section', { class: 'grid grid-cols-2 gap-2.5' }, [this.cards[0].root, this.cards[1].root]));

    const newBtn = htmlEl('button', { type: 'button', class: 'btn btn-gold flex-1' }, ['New game']);
    newBtn.addEventListener('click', () => this.handlers.onNewGame());
    this.undoBtn = htmlEl('button', { type: 'button', class: 'btn flex-1', title: 'Undo (Ctrl+Z)' }, ['Undo']);
    this.undoBtn.addEventListener('click', () => this.handlers.onUndo());
    this.localButtons = htmlEl('div', { class: 'flex gap-2.5' }, [newBtn, this.undoBtn]);
    root.append(this.localButtons);

    this.modeButtons = {
      hotseat: this.buildModeButton('hotseat', '2 players'),
      ai: this.buildModeButton('ai', 'vs Computer'),
      ...(onlineAvailable ? { online: this.buildModeButton('online', 'Online') } : {}),
    };
    this.sideSelect = this.buildSelect('side', [['0', 'Dark (moves first)'], ['1', 'Light']]);
    this.levelSelect = this.buildSelect('level', [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']]);
    this.sideSelect.addEventListener('change', () => this.emitSettings({ humanSide: Number(this.sideSelect.value) as Player }));
    this.levelSelect.addEventListener('change', () => this.emitSettings({ level: this.levelSelect.value as AiLevel }));
    const label = 'flex flex-col gap-1 text-xs uppercase tracking-wider text-ink-faint';
    this.aiOptions = htmlEl('div', { class: 'mt-3 grid grid-cols-2 gap-2.5' }, [
      htmlEl('label', { class: label }, ['You play', this.sideSelect]),
      htmlEl('label', { class: label }, ['Level', this.levelSelect]),
    ]);
    root.append(htmlEl('section', { class: 'card' }, [
      htmlEl('div', {
        class: 'flex overflow-hidden rounded-lg border border-gold/45',
        role: 'group',
        'aria-label': 'Game mode',
      }, Object.values(this.modeButtons)),
      this.aiOptions,
    ]));

    this.onlineHost = htmlEl('section', { class: 'card', 'aria-label': 'Online play', hidden: '' });
    this.leaderboardHost = htmlEl('section', { class: 'card', 'aria-label': 'Leaderboard', hidden: '' });
    root.append(this.onlineHost);

    this.logList = htmlEl('ol', { class: 'm-0 list-none p-0 text-[0.84rem] leading-relaxed tabular-nums' });
    root.append(htmlEl('section', { class: 'card' }, [
      htmlEl('h2', { class: 'mb-1.5 font-serif text-base tracking-[0.08em] text-gold [font-variant:small-caps]' }, ['Move log']),
      htmlEl('div', { class: 'max-h-44 overflow-y-auto [scrollbar-color:rgb(226_182_90/0.4)_transparent] [scrollbar-width:thin]' }, [this.logList]),
    ]));

    const rules = htmlEl('div', {
      class: 'mt-2 space-y-2 text-[0.86rem] leading-relaxed text-ink-dim [&_kbd]:rounded [&_kbd]:border [&_kbd]:border-gold/45 [&_kbd]:px-1 [&_kbd]:text-[0.8em] [&_strong]:font-semibold [&_strong]:text-ink',
    });
    rules.innerHTML = RULES_HTML;
    const summary = htmlEl('summary', {
      class: 'flex cursor-pointer list-none items-center gap-1.5 font-serif text-base tracking-[0.08em] text-gold [font-variant:small-caps] [&::-webkit-details-marker]:hidden '
        + 'before:inline-block before:transition-transform before:content-["▸"] group-open:before:rotate-90 focus-visible:outline-2 focus-visible:outline-gold-hi',
    }, ['How to play']);
    root.append(htmlEl('details', { class: 'card group' }, [summary, rules]));
    root.append(this.leaderboardHost);
  }

  /** Creates the score card for one player. */
  private buildPlayerCard(p: Player): PlayerCard {
    const tag = htmlEl('span', { class: 'ml-auto text-[0.68rem] uppercase tracking-widest text-gold' });
    const supply = htmlEl('span', { class: 'tabular-nums text-ink' });
    const wells = htmlEl('span', { class: 'tabular-nums text-ink' });
    const squares = htmlEl('span', { class: 'tabular-nums text-ink' });
    const wellPips = Array.from({ length: 5 }, () => htmlEl('span', { class: 'size-[7px] rounded-full border border-gold/60' }));
    const dt = 'text-ink-faint';
    const dd = 'm-0 flex items-center justify-end gap-1.5 whitespace-nowrap';
    const root = htmlEl('div', { class: 'card px-3 py-2.5 transition-shadow duration-300' }, [
      htmlEl('div', { class: 'flex items-center gap-2 font-serif text-[1.05rem] tracking-wide' }, [
        htmlEl('span', { class: `inline-block size-4 flex-none rounded-full bead-${p} shadow-[0_2px_3px_rgb(0_0_0/0.55)]` }), PLAYER_NAMES[p], tag,
      ]),
      htmlEl('dl', { class: 'mt-2 grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-0.5 text-sm' }, [
        htmlEl('dt', { class: dt }, ['Supply']), htmlEl('dd', { class: dd }, [supply]),
        htmlEl('dt', { class: dt }, ['Wells']), htmlEl('dd', { class: dd }, [wells, htmlEl('span', { class: 'inline-flex gap-[3px]' }, wellPips)]),
        htmlEl('dt', { class: dt }, ['Squares']), htmlEl('dd', { class: dd }, [squares]),
      ]),
    ]);
    return { root, tag, supply, wells, wellPips, squares, owned: -1 };
  }

  /** Creates one button of the hot-seat / vs-computer segmented control. */
  private buildModeButton(mode: GameMode, label: string): HTMLButtonElement {
    const btn = htmlEl('button', {
      type: 'button',
      class: 'flex-1 px-2 py-1.5 text-[0.92rem] text-ink-dim transition-colors duration-150 not-first:border-l not-first:border-gold/35 hover:text-ink '
        + 'aria-pressed:bg-gradient-to-b aria-pressed:from-[#2a4fbf] aria-pressed:to-royal aria-pressed:text-white focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold-hi',
    }, [label]);
    btn.addEventListener('click', () => this.emitSettings({ mode }));
    return btn;
  }

  /** Creates a <select> with the given [value, label] options. */
  private buildSelect(name: string, options: [string, string][]): HTMLSelectElement {
    const sel = htmlEl('select', {
      name,
      class: 'rounded-md border border-gold/40 bg-walnut-900 px-1.5 py-1 text-sm normal-case tracking-normal text-ink focus-visible:outline-2 focus-visible:outline-gold-hi',
    });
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
    const over = state.phase === 'over' || model.online?.ended === true;

    this.statusDot.classList.toggle('bead-0', state.toMove === 0);
    this.statusDot.classList.toggle('bead-1', state.toMove === 1);
    this.statusDot.hidden = over;
    const doing = state.phase === 'place' ? 'placing' : 'sowing';
    const online = model.online;
    if (settings.mode === 'online' && !online) this.setStatus('Online — start or join a game');
    else if (online && !over && online.side !== state.toMove) {
      const name = online.names[state.toMove];
      this.setStatus(name ? `${name} (${PLAYER_NAMES[state.toMove]}) — ${doing}` : 'Waiting for an opponent to join');
    } else if (!over && isComputer(settings, state.toMove)) this.setStatus(`${PLAYER_NAMES[state.toMove]} (computer) — ${doing}`);
    else if (over) this.setStatus('Game over');
    else this.setStatus(online?.side === state.toMove ? `Your turn: ${stepText(state)}` : stepText(state));
    this.thinking.hidden = !model.aiThinking;
    const counter = turnCounter(state);
    this.turnMain.textContent = counter.main;
    this.turnSub.textContent = counter.sub;

    for (const p of [0, 1] as const) {
      const card = this.cards[p];
      const owned = wellsOwned(state, p);
      card.root.classList.toggle('shadow-glow', !over && state.toMove === p);
      card.root.classList.toggle('border-gold-hi/70', !over && state.toMove === p);
      card.tag.textContent = this.seatTag(settings, online, p);
      card.supply.textContent = String(state.supply[p]);
      card.wells.textContent = `${owned} / ${state.wellsToWin}`;
      card.wellPips.forEach((pip, i) => pip.classList.toggle('pip-on', i < owned));
      if (card.owned >= 0 && owned > card.owned) this.pop(card.wellPips.slice(card.owned, owned));
      card.owned = owned;
      card.squares.textContent = String(squaresOwned(state, p));
    }

    this.undoBtn.disabled = !model.canUndo;
    for (const [mode, btn] of Object.entries(this.modeButtons)) btn.setAttribute('aria-pressed', String(settings.mode === mode));
    this.aiOptions.hidden = settings.mode !== 'ai';
    this.localButtons.hidden = settings.mode === 'online';
    this.onlineHost.hidden = settings.mode !== 'online';
    this.leaderboardHost.hidden = settings.mode !== 'online';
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
      this.logList.append(htmlEl('li', { class: 'italic text-ink-faint' }, ['No moves yet.']));
    }
    const lines = log.flat();
    lines.forEach((line, i) => {
      const dark = / Dark: /.test(line);
      const last = i === lines.length - 1;
      const dot = dark ? 'before:bg-[#08080a] before:ring-1 before:ring-white/25' : 'before:bg-[#f1e8d4]';
      this.logList.append(htmlEl('li', {
        class: `relative pl-3.5 before:absolute before:left-0.5 before:top-[0.6em] before:size-[7px] before:rounded-full ${dot} ${last ? 'text-ink' : 'text-ink-dim'}`,
      }, [line]));
    });
    const scroller = this.logList.parentElement;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    const newest = this.logList.lastElementChild;
    if (newest && lines.length > 0) {
      void animateEl(newest, { opacity: [0, 1], transform: ['translateX(-6px)', 'none'] }, { duration: 0.25 });
    }
  }

  /**
   * Updates the header's account button: the signed-in username (and rating,
   * when known), or an invitation to sign in when `name` is null.
   */
  setAccount(name: string | null, rating?: number): void {
    const btn = this.accountBtn;
    if (!btn) return;
    clearChildren(btn);
    btn.append(htmlEl('span', { class: 'text-gold', 'aria-hidden': 'true' }, ['◉']));
    if (name === null) {
      btn.append('Sign in to play online');
      btn.title = 'Create an account or sign in to play people online and join the leaderboard';
    } else {
      btn.append(htmlEl('span', { class: 'text-ink' }, [name]));
      if (rating !== undefined) btn.append(htmlEl('span', { class: 'tabular-nums text-ink-faint' }, [String(rating)]));
      btn.title = 'Your online lobby, games and leaderboard';
    }
  }

  /** The small label on a player's card: "You", "Computer", the online opponent's name, or nothing. */
  private seatTag(settings: Settings, online: OnlineSeat | null, p: Player): string {
    if (settings.mode === 'ai') return isComputer(settings, p) ? 'Computer' : 'You';
    if (!online) return '';
    if (online.side === p) return 'You';
    return online.names[p] ?? 'Open seat';
  }

  /** Replaces the status text, fading the new text in when it actually changed. */
  private setStatus(text: string): void {
    if (this.statusText.textContent === text) return;
    this.statusText.textContent = text;
    void animateEl(this.statusText, { opacity: [0.2, 1] }, { duration: 0.3 });
  }

  /** Gives newly filled well pips a quick spring "pop". */
  private pop(pips: HTMLElement[]): void {
    for (const pip of pips) {
      void animateEl(pip, { transform: ['scale(0.3)', 'scale(1.6)', 'scale(1)'] }, { duration: 0.45, ease: 'easeOut' });
    }
  }
}
