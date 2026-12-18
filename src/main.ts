/**
 * Browser entry point: loads the stylesheet, mounts the game controller
 * onto the top bar, board, board-toolbar and panel containers declared in
 * index.html, and, when online play is configured, adds the Play /
 * Leaderboards tabs to the top bar.
 * Only the flat board and the panel load here; the 3D board and the
 * Leaderboards page arrive later as separate chunks (see
 * ui/board/BoardSwitcher and ui/TabBar).
 */
import './styles/main.css';
import { ONLINE_CONFIG, type OnlineConfig } from './online/config';
import { byId } from './ui/dom';
import { GameController } from './ui/GameController';
import { TabBar } from './ui/TabBar';
import type { LeaderboardsPage } from './ui/leaderboards/LeaderboardsPage';

/** Creates the game, and the page tabs when there is an online backend to rank players. */
function start(): void {
  const game = new GameController({ header: byId('topbar'), board: byId('board'), boardTools: byId('board-tools'), panel: byId('panel') });
  if (ONLINE_CONFIG) mountTabs(game, ONLINE_CONFIG);
}

/**
 * Adds the Play / Leaderboards tabs. The Leaderboards page is imported the
 * first time its tab opens; its "Play ranked" button returns to the Play tab
 * and opens online play.
 */
function mountTabs(game: GameController, config: OnlineConfig): void {
  let page: LeaderboardsPage | null = null;
  const tabs: TabBar = new TabBar(game.navSlot, {
    play: byId('play-view'),
    leaderboards: byId('leaderboards-view'),
    async onLeaderboardsOpen(host) {
      if (!page) {
        const { LeaderboardsPage } = await import('./ui/leaderboards/LeaderboardsPage');
        page ??= new LeaderboardsPage(host, config, {
          onPlay: () => {
            tabs.select('play');
            game.openAccount();
          },
        });
      }
      await page.open();
    },
  });
}

start();
