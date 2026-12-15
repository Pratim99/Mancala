/**
 * The online card in the side panel and the leaderboard card. Pure DOM:
 * it draws whichever screen the coordinator asks for (connecting, sign in,
 * lobby, game) and reports button presses through OnlineActions. It holds
 * no online state of its own.
 */
import { PLAYER_NAMES, type Player } from '../../core';
import { USERNAME_PATTERN, type OnlineGame, type Profile } from '../../online/protocol';
import type { CaptchaStatus } from '../../online/turnstile';
import { clearChildren, htmlEl } from '../dom';

/** What the player can ask the online coordinator to do. */
export interface OnlineActions {
  signIn(email: string, password: string): void;
  signUp(email: string, password: string, username: string): void;
  signOut(): void;
  createGame(side: Player): void;
  joinGame(code: string): void;
  resumeGame(gameId: string): void;
  cancelGame(): void;
  resign(): void;
  backToLobby(): void;
}

/** One unfinished game in the lobby list. */
export interface OpenGameItem {
  game: OnlineGame;
  /** The opponent's username, or null while nobody has joined. */
  opponent: string | null;
  yourTurn: boolean;
}

/** Everything the lobby screen shows. */
export interface LobbyModel {
  profile: Profile | null;
  openGames: OpenGameItem[];
}

/** The turn clock of an active game, as shown in the card. */
export interface TurnClock {
  /** The side whose turn it is. */
  toMove: Player;
  /** True when it is the local player's turn. */
  yours: boolean;
  /** Milliseconds left this turn (negative once it has run out). */
  msLeft: number;
}

/** Everything the in-game screen shows. */
export interface GameModel {
  game: OnlineGame;
  /** The local player's side, or null when watching someone else's game. */
  side: Player | null;
  /** Profiles of the Dark and Light players (null for an open seat or while loading). */
  players: [Profile | null, Profile | null];
  /** The shareable invite link, or null when the invite code is not known. */
  inviteUrl: string | null;
}

/** The line under the human check for each of its states (null: no line). */
const CAPTCHA_NOTES: Record<CaptchaStatus, string | null> = {
  pending: 'Checking that you are human…',
  ready: null,
  expired: 'The check expired; it is running again.',
  error: 'The human check could not run. Reload the page, or allow challenges.cloudflare.com if a blocker is on.',
};

/** Tone of the one-line message under the card's content. */
export type MessageTone = 'info' | 'error';

/** Shared Tailwind classes. */
const LABEL = 'flex flex-col gap-1 text-xs uppercase tracking-wider text-ink-faint';
const INPUT = 'rounded-md border border-gold/40 bg-walnut-900 px-2 py-1.5 text-sm normal-case tracking-normal text-ink '
  + 'placeholder:text-ink-faint focus-visible:outline-2 focus-visible:outline-gold-hi';
const HEADING = 'mb-2 font-serif text-base tracking-[0.08em] text-gold [font-variant:small-caps]';

/** Renders the online and leaderboard cards. */
export class OnlineView {
  private readonly body: HTMLElement;
  /** The turn-clock line of the active game card, or null when no game is active. */
  private clock: HTMLElement | null = null;
  private readonly message: HTMLElement;
  private readonly board: HTMLOListElement;
  /** Set while a resign needs a second click to confirm (no browser dialogs). */
  private resignArmed = false;
  /** The sign-in form's submit button and human-check note, while that form is shown. */
  private authSubmit: HTMLButtonElement | null = null;
  private captchaNote: HTMLElement | null = null;

  /** Builds both cards' frames inside the panel's online and leaderboard slots. */
  constructor(host: HTMLElement, leaderboardHost: HTMLElement, private readonly actions: OnlineActions) {
    this.body = htmlEl('div', { class: 'flex flex-col gap-3' });
    this.message = htmlEl('p', { class: 'mt-2 text-sm', role: 'status', hidden: '' });
    clearChildren(host);
    host.append(htmlEl('h2', { class: HEADING }, ['Online play']), this.body, this.message);

    this.board = htmlEl('ol', { class: 'm-0 list-none p-0 text-sm tabular-nums' });
    clearChildren(leaderboardHost);
    leaderboardHost.append(htmlEl('h2', { class: HEADING }, ['Leaderboard']), this.board);
  }

  // ---------------------------------------------------------------- screens

  /** Shows a short "please wait" line, e.g. while connecting. */
  showLoading(text: string): void {
    this.setBody([htmlEl('p', { class: 'animate-pulse text-sm italic text-ink-dim' }, [text])]);
  }

  /**
   * Shows the sign-in / create-account form. `hint` explains why (e.g. an
   * invite link needs an account). With `captcha`, the form gets an empty
   * slot for the human check, which is returned for the caller to fill, and
   * its submit button stays off until setCaptchaStatus('ready').
   */
  showSignedOut(hint: string | null, captcha = false): HTMLElement | null {
    let signUp = false;
    const email = htmlEl('input', { type: 'email', name: 'email', autocomplete: 'email', required: '', class: INPUT });
    const password = htmlEl('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: '', minlength: 8, class: INPUT });
    const username = htmlEl('input', {
      type: 'text', name: 'username', autocomplete: 'username', minlength: 3, maxlength: 20,
      pattern: USERNAME_PATTERN.source.slice(1, -1), placeholder: 'letters, digits, _', class: INPUT,
    });
    const userRow = htmlEl('label', { class: LABEL, hidden: '' }, ['Username', username]);
    const submit = htmlEl('button', { type: 'submit', class: 'btn btn-gold' }, ['Sign in']);
    const toggle = htmlEl('button', { type: 'button', class: 'text-sm text-gold underline-offset-2 hover:underline' });

    /** Switches the form between "sign in" and "create account". */
    const setMode = (up: boolean): void => {
      signUp = up;
      userRow.hidden = !up;
      username.required = up;
      password.autocomplete = up ? 'new-password' : 'current-password';
      submit.textContent = up ? 'Create account' : 'Sign in';
      toggle.textContent = up ? 'I already have an account' : 'New here? Create an account';
    };
    setMode(false);
    toggle.addEventListener('click', () => setMode(!signUp));

    const slot = captcha ? htmlEl('div', { class: 'min-h-[65px]' }) : null;
    const note = htmlEl('p', { class: 'text-xs text-ink-dim', hidden: '' });
    const form = htmlEl('form', { class: 'flex flex-col gap-2.5' }, [
      htmlEl('label', { class: LABEL }, ['Email', email]),
      htmlEl('label', { class: LABEL }, ['Password', password]),
      userRow,
      ...(slot ? [slot, note] : []),
      submit,
      toggle,
    ]);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (signUp) this.actions.signUp(email.value.trim(), password.value, username.value.trim());
      else this.actions.signIn(email.value.trim(), password.value);
    });
    const intro = hint ?? 'Sign in to play other people, keep your record and climb the leaderboard.';
    this.setBody([htmlEl('p', { class: 'text-sm text-ink-dim' }, [intro]), form]);
    this.authSubmit = submit;
    this.captchaNote = note;
    if (captcha) this.setCaptchaStatus('pending');
    return slot;
  }

  /** Shows the human check's state and allows submitting only while it holds a fresh token. */
  setCaptchaStatus(status: CaptchaStatus): void {
    if (!this.authSubmit || !this.captchaNote) return;
    this.authSubmit.disabled = status !== 'ready';
    const text = CAPTCHA_NOTES[status];
    this.captchaNote.hidden = text === null;
    this.captchaNote.textContent = text ?? '';
  }

  /** Shows the lobby: your profile, start or join a game, and your unfinished games. */
  showLobby(model: LobbyModel): void {
    const p = model.profile;
    const who = htmlEl('div', { class: 'flex items-baseline justify-between gap-2' }, [
      htmlEl('span', { class: 'font-serif text-lg text-ink' }, [p?.username ?? '…']),
      htmlEl('span', { class: 'text-sm text-ink-dim tabular-nums' }, [p ? `Rating ${p.rating} · ${record(p)}` : '']),
    ]);

    const side = htmlEl('select', { name: 'side', class: INPUT }, [
      htmlEl('option', { value: '0' }, ['Dark (moves first)']),
      htmlEl('option', { value: '1' }, ['Light']),
    ]);
    const create = htmlEl('button', { type: 'button', class: 'btn btn-gold' }, ['New game']);
    create.addEventListener('click', () => this.actions.createGame(Number(side.value) as Player));

    const code = htmlEl('input', {
      type: 'text', name: 'code', maxlength: 7, placeholder: 'Invite code', autocomplete: 'off',
      class: `${INPUT} min-w-0 flex-1 uppercase tracking-[0.2em]`,
    });
    const join = htmlEl('button', { type: 'submit', class: 'btn' }, ['Join']);
    const joinForm = htmlEl('form', { class: 'flex gap-2' }, [code, join]);
    joinForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this.actions.joinGame(code.value);
    });

    const games = model.openGames.map((item) => this.openGameRow(item));
    const signOut = htmlEl('button', { type: 'button', class: 'self-start text-sm text-ink-faint underline-offset-2 hover:text-ink hover:underline' }, ['Sign out']);
    signOut.addEventListener('click', () => this.actions.signOut());

    this.setBody([
      who,
      htmlEl('div', { class: 'grid grid-cols-[1fr_auto] items-end gap-2' }, [htmlEl('label', { class: LABEL }, ['You play', side]), create]),
      joinForm,
      ...(games.length ? [htmlEl('div', { class: 'flex flex-col gap-1.5' }, [
        htmlEl('h3', { class: 'text-xs uppercase tracking-wider text-ink-faint' }, ['Your games']), ...games,
      ])] : []),
      signOut,
    ]);
  }

  /** Shows the game in progress (or finished): players, invite link while waiting, and actions. */
  showGame(model: GameModel): void {
    const { game, side, players } = model;
    this.resignArmed = false;
    this.clock = null;
    const rows: HTMLElement[] = [];

    rows.push(htmlEl('div', { class: 'grid grid-cols-2 gap-2 text-sm' }, [0, 1].map((p) => {
      const profile = players[p];
      const name = profile?.username ?? (game[p === 0 ? 'dark' : 'light'] ? '…' : 'Open seat');
      const delta = game.rating_delta ? game.rating_delta[p] : null;
      return htmlEl('div', { class: 'flex flex-col' }, [
        htmlEl('span', { class: 'flex items-center gap-1.5' }, [
          htmlEl('span', { class: `inline-block size-3 rounded-full bead-${p}` }),
          htmlEl('span', { class: side === p ? 'text-gold-hi' : 'text-ink' }, [side === p ? `${name} (you)` : name]),
        ]),
        htmlEl('span', { class: 'text-ink-faint tabular-nums' }, [
          profile ? `${PLAYER_NAMES[p]} · ${profile.rating}${delta !== null ? ` (${delta >= 0 ? '+' : ''}${delta})` : ''}` : PLAYER_NAMES[p],
        ]),
      ]);
    })));

    if (game.status === 'waiting' && model.inviteUrl && game.code) {
      const inviteUrl = model.inviteUrl;
      const link = htmlEl('input', { type: 'text', readonly: '', value: inviteUrl, class: `${INPUT} min-w-0 flex-1`, 'aria-label': 'Invite link' });
      const copy = htmlEl('button', { type: 'button', class: 'btn' }, ['Copy']);
      copy.addEventListener('click', () => {
        link.select();
        void navigator.clipboard?.writeText(inviteUrl).then(() => { copy.textContent = 'Copied'; }, () => {});
      });
      rows.push(
        htmlEl('p', { class: 'text-sm text-ink-dim' }, [
          'Send this link to your opponent, or tell them the code ',
          htmlEl('strong', { class: 'tracking-[0.2em] text-gold-hi' }, [game.code]),
          '. The game starts when they join.',
        ]),
        htmlEl('div', { class: 'flex gap-2' }, [link, copy]),
        this.button('Cancel game', () => this.actions.cancelGame()),
      );
    } else if (game.status === 'active') {
      this.clock = htmlEl('p', { class: 'text-sm tabular-nums text-ink-dim', 'aria-live': 'off' });
      rows.push(this.clock);
      const buttons: HTMLElement[] = [this.button('Lobby', () => this.actions.backToLobby(), 'Leave this screen; the game stays open')];
      if (side !== null) {
        const resign = this.button('Resign', () => {
          if (!this.resignArmed) {
            this.resignArmed = true;
            resign.textContent = 'Confirm resign';
            resign.classList.add('border-crimson', 'text-[#ffb3c0]');
            return;
          }
          this.actions.resign();
        });
        buttons.push(resign);
      }
      rows.push(htmlEl('div', { class: 'flex gap-2.5 [&>*]:flex-1' }, buttons));
    } else {
      rows.push(
        htmlEl('p', { class: 'text-sm text-ink' }, [describeEnd(game, side, players)]),
        this.button('Back to lobby', () => this.actions.backToLobby(), undefined, true),
      );
    }
    this.setBody(rows);
  }

  /**
   * Shows how long the player to move has left this turn, e.g. "Your turn ·
   * 4:32 left". Turns gold under a minute. `null` clears it.
   */
  showClock(clock: TurnClock | null): void {
    if (!this.clock) return;
    if (!clock) {
      this.clock.textContent = '';
      return;
    }
    const secs = Math.max(0, Math.ceil(clock.msLeft / 1000));
    const time = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    const who = clock.yours ? 'Your turn' : `${PLAYER_NAMES[clock.toMove]}'s turn`;
    this.clock.textContent = secs > 0 ? `${who} · ${time} left` : `${who} · time is up`;
    this.clock.classList.toggle('text-gold-hi', secs < 60);
    this.clock.classList.toggle('text-ink-dim', secs >= 60);
  }

  /** Fills the leaderboard; `meId` highlights the signed-in player. */
  showLeaderboard(top: Profile[], meId: string | null): void {
    clearChildren(this.board);
    if (top.length === 0) {
      this.board.append(htmlEl('li', { class: 'italic text-ink-faint' }, ['No ranked games yet. Be the first!']));
      return;
    }
    top.forEach((p, i) => {
      this.board.append(htmlEl('li', {
        class: `grid grid-cols-[1.6em_1fr_auto_auto] gap-x-2 py-0.5 ${p.id === meId ? 'text-gold-hi' : 'text-ink-dim'}`,
      }, [
        htmlEl('span', { class: 'text-ink-faint' }, [String(i + 1)]),
        htmlEl('span', { class: 'truncate' }, [p.username]),
        htmlEl('span', { class: 'text-ink-faint' }, [record(p)]),
        htmlEl('span', { class: 'text-right' }, [String(p.rating)]),
      ]));
    });
  }

  /** Shows (or clears, with null) the one-line message under the card. */
  setMessage(text: string | null, tone: MessageTone = 'info'): void {
    this.message.hidden = !text;
    this.message.textContent = text ?? '';
    this.message.className = `mt-2 text-sm ${tone === 'error' ? 'text-[#ffb3c0]' : 'text-ink-dim'}`;
  }

  // ---------------------------------------------------------------- helpers

  /** Replaces the card's content. */
  private setBody(children: HTMLElement[]): void {
    this.authSubmit = null;
    this.captchaNote = null;
    clearChildren(this.body);
    this.body.append(...children);
  }

  /** Makes a button that calls `onClick`. */
  private button(label: string, onClick: () => void, title?: string, gold = false): HTMLButtonElement {
    const btn = htmlEl('button', { type: 'button', class: gold ? 'btn btn-gold' : 'btn', title }, [label]);
    btn.addEventListener('click', onClick);
    return btn;
  }

  /** One row of the "Your games" list, with a Resume button. */
  private openGameRow(item: OpenGameItem): HTMLElement {
    const { game } = item;
    const text = game.status === 'waiting'
      ? `Waiting for an opponent${game.code ? ` · code ${game.code}` : ''}`
      : `vs ${item.opponent ?? '…'} · ${item.yourTurn ? 'your turn' : 'their turn'}`;
    const resume = this.button('Open', () => this.actions.resumeGame(game.id));
    resume.classList.add('px-3', 'py-1', 'text-sm');
    return htmlEl('div', { class: 'flex items-center justify-between gap-2 text-sm' }, [
      htmlEl('span', { class: item.yourTurn ? 'text-gold-hi' : 'text-ink-dim' }, [text]),
      resume,
    ]);
  }
}

/** "3–1–0" style win–loss–draw record. */
function record(p: Profile): string {
  return `${p.wins}–${p.losses}–${p.draws}`;
}

/** One sentence describing how a finished or cancelled game ended. */
export function describeEnd(game: OnlineGame, side: Player | null, players: [Profile | null, Profile | null]): string {
  if (game.status === 'aborted') return 'This game was cancelled before anyone joined.';
  const r = game.result;
  if (!r) return 'This game is over.';
  if (r.winner === null) return 'The game ended in a draw.';
  const winner = side === r.winner ? 'You' : players[r.winner]?.username ?? PLAYER_NAMES[r.winner];
  const how = r.reason === 'resign' ? 'by resignation'
    : r.reason === 'timeout' ? 'on time (the turn clock ran out)'
      : r.reason === 'wells' ? 'by holding 5 wells' : 'on the final count';
  return `${winner} won ${how}.`;
}
