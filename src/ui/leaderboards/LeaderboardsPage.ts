/**
 * Runs the Leaderboards tab: loads the shared online backend on first open,
 * reads the open board and the signed-in player's standing, and hands them
 * to LeaderboardsView.
 *
 * Boards are read fresh when the tab opens or a board is picked, unless the
 * same board was read less than REFRESH_MS ago. Results that arrive after the
 * player switched to another board are dropped.
 *
 * Technical debt: the "This week" board adds up rating_history rows in the
 * browser (at most CLIMB_ROWS_LIMIT of them). That is fine for today's
 * player numbers; once a week holds thousands of rated matches it should
 * become a database view or function that returns the totals.
 */
import { loadBackend, type OnlineBackend } from '../../online/backend';
import type { OnlineConfig } from '../../online/config';
import { boardScore, climbers, climbWindowStart, sharedRanks, type BoardKind } from '../../online/leaderboards';
import type { Profile } from '../../online/protocol';
import { LEADERBOARD_MIN_MATCHES } from '../../online/rating';
import { LeaderboardsView, type BoardRow, type Standing } from './LeaderboardsView';

/** Players listed per board. */
const BOARD_SIZE = 50;

/** Rating changes read for the "This week" board (see the technical-debt note above). */
const CLIMB_ROWS_LIMIT = 5000;

/** A board read more recently than this is shown again without asking the server. */
const REFRESH_MS = 30_000;

/** What the page needs from the rest of the app. */
export interface LeaderboardsHandlers {
  /** Go to online play (the Play tab's sign-in or lobby card). */
  onPlay(): void;
}

/** One board's rows and when they were read. */
interface CachedBoard {
  rows: BoardRow[];
  at: number;
}

/** Owns the Leaderboards tab's data and view. */
export class LeaderboardsPage {
  private readonly view: LeaderboardsView;
  private backend: OnlineBackend | null = null;
  private kind: BoardKind = 'rating';
  private readonly cache = new Map<BoardKind, CachedBoard>();
  /** Bumped on every load so late replies for an older request are ignored. */
  private loadId = 0;

  /** Builds the empty page inside `host`. Nothing is read until open(). */
  constructor(host: HTMLElement, private readonly config: OnlineConfig, private readonly handlers: LeaderboardsHandlers) {
    this.view = new LeaderboardsView(host, {
      onBoard: (kind) => this.selectBoard(kind),
      onPlay: () => this.handlers.onPlay(),
      onRetry: () => void this.load(true),
    });
    this.view.selectBoard(this.kind);
  }

  /** The tab was opened: connect on first use, then refresh the open board and the standing. */
  async open(): Promise<void> {
    await this.load(false);
  }

  /** Switches to board `kind` and loads it. */
  private selectBoard(kind: BoardKind): void {
    if (kind === this.kind) return;
    this.kind = kind;
    this.view.selectBoard(kind);
    void this.load(false);
  }

  /** Loads the open board (from the cache when fresh, unless `force`) and the player's standing. */
  private async load(force: boolean): Promise<void> {
    const id = ++this.loadId;
    const kind = this.kind;
    const cached = this.cache.get(kind);
    if (cached && !force && Date.now() - cached.at < REFRESH_MS) {
      this.view.showBoard(kind, cached.rows);
      return;
    }
    if (!cached) this.view.showLoading();
    try {
      const backend = await this.connect();
      const [rows, standing] = await Promise.all([this.readBoard(backend, kind), this.readStanding(backend)]);
      if (id !== this.loadId) return;
      this.cache.set(kind, { rows, at: Date.now() });
      this.view.showBoard(kind, rows);
      this.view.showStanding(standing);
    } catch (err) {
      if (id !== this.loadId) return;
      this.view.showError(err instanceof Error ? err.message : 'Could not load the leaderboard.');
    }
  }

  /** The shared backend, loaded once; signing in or out refreshes the page. */
  private async connect(): Promise<OnlineBackend> {
    if (this.backend) return this.backend;
    const backend = await loadBackend(this.config);
    this.backend = backend;
    backend.onAuthChange(() => {
      this.cache.clear();
      void this.load(true);
    });
    return backend;
  }

  /** Reads one board's rows, ranked, with the signed-in player marked. */
  private async readBoard(backend: OnlineBackend, kind: BoardKind): Promise<BoardRow[]> {
    const meId = backend.user()?.id ?? null;
    if (kind === 'climbers') {
      const changes = await backend.ratingChangesSince(climbWindowStart(new Date()), CLIMB_ROWS_LIMIT);
      const climbs = climbers(changes, BOARD_SIZE);
      const profiles = new Map((await backend.profiles(climbs.map((c) => c.player))).map((p) => [p.id, p]));
      // A climber whose account was deleted since has no profile; leave them out.
      const shown = climbs.filter((c) => profiles.has(c.player));
      const ranks = sharedRanks(shown.map((c) => c.gain));
      return shown.map((climb, i) => ({ rank: ranks[i], profile: profiles.get(climb.player)!, me: climb.player === meId, climb }));
    }
    const top = await backend.leaderboard(BOARD_SIZE, kind);
    const ranks = sharedRanks(top.map((p) => boardScore(kind, p)));
    return top.map((profile, i) => ({ rank: ranks[i], profile, me: profile.id === meId }));
  }

  /** The signed-in player's place on the rating board, or null when signed out. */
  private async readStanding(backend: OnlineBackend): Promise<Standing | null> {
    const me = backend.user();
    if (!me) return null;
    const [profile] = await backend.profiles([me.id]);
    if (!profile) return null;
    const [above, listed] = await Promise.all([
      isListed(profile) ? backend.playersRatedAbove(profile.rating) : Promise.resolve(0),
      backend.playersRatedAbove(-1),
    ]);
    return { profile, rank: isListed(profile) ? above + 1 : null, listed };
  }
}

/** True once a player has enough rated matches for the rating and wins boards. */
function isListed(p: Profile): boolean {
  return p.games_played >= LEADERBOARD_MIN_MATCHES;
}
