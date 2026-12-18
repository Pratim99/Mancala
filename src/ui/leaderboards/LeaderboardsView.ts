/**
 * The Leaderboards page's DOM: a heading, the "Your standing" card, the
 * board switcher (Top rated / Most wins / This week) and the ranked table.
 * Pure DOM: it draws what LeaderboardsPage hands it and reports clicks
 * through LeaderboardsActions; it never touches the network.
 *
 * Each player name is followed by an empty flair slot
 * (`data-flair-for="<player id>"`), kept for the equipped flairs and titles
 * of the cosmetic rewards work.
 */
import { BOARDS, matchesUntilListed, recordText, winRate, type BoardKind, type Climb } from '../../online/leaderboards';
import type { Profile } from '../../online/protocol';
import { formatRating, isProvisional, PROVISIONAL_MATCHES } from '../../online/rating';
import { clearChildren, htmlEl } from '../dom';

/** One ranked row of a board. */
export interface BoardRow {
  /** Place on the board; tied players share a place. */
  rank: number;
  profile: Profile;
  /** True for the signed-in player. */
  me: boolean;
  /** The week's gain, on the climbers board only. */
  climb?: Climb;
}

/** The signed-in player's standing, as shown in the card above the boards. */
export interface Standing {
  profile: Profile;
  /** Place on the rating board, or null while not listed yet. */
  rank: number | null;
  /** Players listed on the rating board. */
  listed: number;
}

/** What the page asks of its owner. */
export interface LeaderboardsActions {
  /** Switch to another board. */
  onBoard(kind: BoardKind): void;
  /** "Sign in to play ranked" / "Play ranked": go to online play. */
  onPlay(): void;
  /** "Try again" after a failed load. */
  onRetry(): void;
}

/** Tint of the rank badge for the top three places (gold, silver, bronze). */
const MEDALS = ['bg-gold text-[#1d1405]', 'bg-[#c9ccd3] text-[#16171a]', 'bg-[#b07a4a] text-[#1b110b]'];

/** The table's columns per board: header text and its alignment class. */
const COLUMNS: Record<BoardKind, [string, string][]> = {
  rating: [['#', ''], ['Player', 'text-left'], ['Rating', 'text-right'], ['W–L–D', 'text-right max-sm:hidden'], ['Win %', 'text-right']],
  wins: [['#', ''], ['Player', 'text-left'], ['Wins', 'text-right'], ['Matches', 'text-right max-sm:hidden'], ['Rating', 'text-right']],
  climbers: [['#', ''], ['Player', 'text-left'], ['Gained', 'text-right'], ['Matches', 'text-right max-sm:hidden'], ['Rating', 'text-right']],
};

/** Grid template shared by the header row and every player row, so columns line up. */
const GRID = 'grid grid-cols-[2.25rem_minmax(0,1fr)_4.5rem_5.5rem_4rem] items-center gap-x-3 max-sm:grid-cols-[2rem_minmax(0,1fr)_4.25rem_3.75rem]';

/** Renders the Leaderboards page inside its host element. */
export class LeaderboardsView {
  private readonly standing: HTMLElement;
  private readonly tabs: Record<BoardKind, HTMLButtonElement>;
  private readonly blurb: HTMLElement;
  private readonly table: HTMLElement;

  /** Builds the page's frame (heading, standing card, board tabs, empty table) inside `host`. */
  constructor(host: HTMLElement, private readonly actions: LeaderboardsActions) {
    clearChildren(host);
    this.standing = htmlEl('section', { class: 'card', 'aria-label': 'Your standing' });
    this.tabs = {
      rating: this.buildTab('rating'),
      wins: this.buildTab('wins'),
      climbers: this.buildTab('climbers'),
    };
    this.blurb = htmlEl('p', { class: 'mt-3 text-sm text-ink-faint' });
    this.table = htmlEl('div', { role: 'table', 'aria-label': 'Leaderboard', class: 'mt-4' });
    host.append(htmlEl('div', { class: 'mx-auto flex w-full max-w-[760px] flex-col gap-4' }, [
      htmlEl('div', { class: 'flex flex-col gap-1 pt-2' }, [
        htmlEl('h2', { class: 'm-0 text-2xl font-semibold tracking-tight' }, ['Leaderboards']),
        htmlEl('p', { class: 'm-0 text-sm text-ink-dim' }, ['Ranked matches only. Win best-of-5 matches to climb.']),
      ]),
      this.standing,
      htmlEl('section', { class: 'card' }, [
        htmlEl('div', { class: 'seg flex w-full', role: 'group', 'aria-label': 'Board' }, Object.values(this.tabs)),
        this.blurb,
        this.table,
      ]),
    ]));
  }

  /** Marks `kind` as the open board and shows its explanation. */
  selectBoard(kind: BoardKind): void {
    for (const [id, btn] of Object.entries(this.tabs)) btn.setAttribute('aria-pressed', String(id === kind));
    this.blurb.textContent = BOARDS[kind].blurb;
  }

  /** Shows a quiet loading line in place of the table. */
  showLoading(): void {
    this.setTable([htmlEl('p', { class: 'py-6 text-center text-sm text-ink-faint' }, ['Loading…'])]);
  }

  /** Shows a failed load with a "Try again" button. */
  showError(message: string): void {
    const retry = htmlEl('button', { type: 'button', class: 'btn mt-3' }, ['Try again']);
    retry.addEventListener('click', () => this.actions.onRetry());
    this.setTable([htmlEl('div', { class: 'py-6 text-center text-sm text-[#ffb3c0]' }, [message, htmlEl('br'), retry])]);
  }

  /** Fills the table for board `kind`; an empty list shows an invitation instead. */
  showBoard(kind: BoardKind, rows: readonly BoardRow[]): void {
    if (rows.length === 0) {
      const text = kind === 'climbers'
        ? 'Nobody has gained rating this week yet. Win a ranked match to top this list.'
        : 'Nobody is listed yet. Finish 5 ranked matches to be the first.';
      this.setTable([htmlEl('p', { class: 'py-6 text-center text-sm text-ink-faint' }, [text])]);
      return;
    }
    const header = htmlEl('div', { role: 'row', class: `${GRID} border-b border-line px-2 pb-2 text-xs font-medium text-ink-faint` },
      COLUMNS[kind].map(([text, align]) => htmlEl('span', { role: 'columnheader', class: align }, [text])));
    this.setTable([header, ...rows.map((row) => this.buildRow(kind, row))]);
  }

  /**
   * Fills the "Your standing" card: the signed-in player's place, rating and
   * record, or what they need to get listed. `null` (signed out) invites
   * them to sign in.
   */
  showStanding(standing: Standing | null): void {
    clearChildren(this.standing);
    const play = htmlEl('button', { type: 'button', class: 'btn btn-gold flex-none' }, [standing ? 'Play ranked' : 'Sign in to play ranked']);
    play.addEventListener('click', () => this.actions.onPlay());
    if (!standing) {
      this.standing.append(htmlEl('div', { class: 'flex flex-wrap items-center justify-between gap-3' }, [
        htmlEl('p', { class: 'm-0 text-sm text-ink-dim' }, ['Sign in and play ranked matches to get your name on the board.']),
        play,
      ]));
      return;
    }
    const p = standing.profile;
    const toGo = matchesUntilListed(p);
    const place = standing.rank !== null
      ? `#${standing.rank}`
      : '—';
    const note = toGo > 0
      ? `${toGo} more ranked ${toGo === 1 ? 'match' : 'matches'} to join the board.`
      : isProvisional(p.games_played)
        ? `Rating settles after ${PROVISIONAL_MATCHES} ranked matches (${PROVISIONAL_MATCHES - p.games_played} to go).`
        : `Ranked ${standing.rank} of ${standing.listed} listed players.`;
    this.standing.append(
      htmlEl('div', { class: 'flex flex-wrap items-center justify-between gap-3' }, [
        htmlEl('div', { class: 'min-w-0' }, [
          htmlEl('p', { class: 'm-0 text-xs font-medium text-ink-faint' }, ['Your standing']),
          htmlEl('p', { class: 'm-0 truncate text-lg font-semibold' }, [p.username]),
        ]),
        play,
      ]),
      htmlEl('dl', { class: 'mt-3 grid grid-cols-2 gap-x-2 gap-y-3 sm:grid-cols-4' }, [
        stat('Place', place),
        stat('Rating', formatRating(p.rating, p.games_played)),
        stat('Record', recordText(p)),
        stat('Win %', p.games_played > 0 ? `${winRate(p)}%` : '—'),
      ]),
      htmlEl('p', { class: 'mt-3 mb-0 text-sm text-ink-dim' }, [note]),
    );
  }

  // ---------------------------------------------------------------- helpers

  /** Creates one board tab button. */
  private buildTab(kind: BoardKind): HTMLButtonElement {
    const btn = htmlEl('button', { type: 'button' }, [BOARDS[kind].label]);
    btn.addEventListener('click', () => this.actions.onBoard(kind));
    return btn;
  }

  /** Builds one player row: rank badge, name (and flair slot), then the board's three numbers. */
  private buildRow(kind: BoardKind, row: BoardRow): HTMLElement {
    const p = row.profile;
    const badge = htmlEl('span', {
      class: `inline-flex size-7 items-center justify-center rounded-full text-xs font-semibold tabular-nums ${MEDALS[row.rank - 1] ?? 'text-ink-faint'}`,
    }, [String(row.rank)]);
    const name = htmlEl('span', { role: 'cell', class: 'flex min-w-0 items-center gap-2' }, [
      htmlEl('span', { class: `truncate font-medium ${row.me ? 'text-gold-hi' : 'text-ink'}` }, [p.username]),
      htmlEl('span', { class: 'flex-none empty:hidden', 'data-flair-for': p.id }),
      ...(row.me ? [htmlEl('span', { class: 'flex-none rounded-full bg-gold/15 px-1.5 text-[0.68rem] font-medium text-gold' }, ['You'])] : []),
    ]);
    const rating = formatRating(p.rating, p.games_played);
    const cells: [string, string][] = kind === 'rating'
      ? [[rating, 'font-semibold text-ink'], [recordText(p), 'text-ink-dim max-sm:hidden'], [`${winRate(p)}%`, 'text-ink-dim']]
      : kind === 'wins'
        ? [[String(p.wins), 'font-semibold text-ink'], [String(p.games_played), 'text-ink-dim max-sm:hidden'], [rating, 'text-ink-dim']]
        : [[`+${row.climb?.gain ?? 0}`, 'font-semibold text-[#7fd6a8]'], [String(row.climb?.matches ?? 0), 'text-ink-dim max-sm:hidden'], [rating, 'text-ink-dim']];
    return htmlEl('div', {
      role: 'row',
      class: `${GRID} rounded-xl px-2 py-2 text-sm tabular-nums ${row.me ? 'bg-gold/8 ring-1 ring-gold/30' : 'odd:bg-white/[0.025]'}`,
    }, [
      htmlEl('span', { role: 'cell' }, [badge]),
      name,
      ...cells.map(([text, cls]) => htmlEl('span', { role: 'cell', class: `text-right ${cls}` }, [text])),
    ]);
  }

  /** Replaces the table's content. */
  private setTable(children: HTMLElement[]): void {
    clearChildren(this.table);
    this.table.append(...children);
  }
}

/** One labelled number in the standing card. */
function stat(label: string, value: string): HTMLElement {
  return htmlEl('div', { class: 'flex flex-col gap-0.5' }, [
    htmlEl('dt', { class: 'text-[0.7rem] text-ink-faint' }, [label]),
    htmlEl('dd', { class: 'm-0 text-lg font-semibold tabular-nums text-ink' }, [value]),
  ]);
}
