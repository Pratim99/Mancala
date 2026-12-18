/**
 * The page tabs in the top bar: "Play" (the board and panel) and
 * "Leaderboards". Each tab shows one page element and hides the other.
 *
 * The open tab lives in the address as a hash (#leaderboards), so the tab
 * can be linked to and the browser's Back button returns to the game. The
 * Leaderboards page's code is loaded the first time the tab is opened, so
 * players who only play pay nothing for it.
 */
import { htmlEl } from './dom';

/** The tabs, in the order shown. */
export type TabId = 'play' | 'leaderboards';

/** What the bar needs from the page around it. */
export interface TabPages {
  /** The element holding the game (board and panel). */
  play: HTMLElement;
  /** The empty element the Leaderboards page is built in. */
  leaderboards: HTMLElement;
  /** Called every time the Leaderboards tab opens (the page refreshes its data). Called after the first load. */
  onLeaderboardsOpen(host: HTMLElement): Promise<void> | void;
}

/** Tab labels. */
const LABELS: Record<TabId, string> = { play: 'Play', leaderboards: 'Leaderboards' };

/** The address hash of each tab ('' for the default tab). */
const HASHES: Record<TabId, string> = { play: '', leaderboards: '#leaderboards' };

/** The segmented tab control in the top bar, and the page switching behind it. */
export class TabBar {
  private readonly buttons: Record<TabId, HTMLButtonElement>;
  private current: TabId | null = null;

  /** Builds the tabs inside `slot`, then opens the tab named by the address (Play when none). */
  constructor(slot: HTMLElement, private readonly pages: TabPages) {
    this.buttons = {
      play: this.buildButton('play'),
      leaderboards: this.buildButton('leaderboards'),
    };
    slot.append(htmlEl('nav', { class: 'seg', 'aria-label': 'Pages' }, Object.values(this.buttons)));
    window.addEventListener('hashchange', () => this.show(tabFromHash(location.hash)));
    this.show(tabFromHash(location.hash));
  }

  /** Opens `tab` and records it in the address (one history entry per change). */
  select(tab: TabId): void {
    if (tab === this.current) return;
    const url = `${location.pathname}${location.search}${HASHES[tab]}`;
    history.pushState(null, '', url);
    this.show(tab);
  }

  /** Shows `tab`'s page, hides the other, and updates the buttons. */
  private show(tab: TabId): void {
    if (tab === this.current) return;
    this.current = tab;
    for (const [id, btn] of Object.entries(this.buttons)) btn.setAttribute('aria-pressed', String(id === tab));
    this.pages.play.hidden = tab !== 'play';
    this.pages.leaderboards.hidden = tab !== 'leaderboards';
    window.scrollTo({ top: 0 });
    if (tab === 'leaderboards') void this.pages.onLeaderboardsOpen(this.pages.leaderboards);
  }

  /** Creates one tab button. */
  private buildButton(tab: TabId): HTMLButtonElement {
    const btn = htmlEl('button', { type: 'button', class: 'px-2.5 sm:px-3.5' }, [LABELS[tab]]);
    btn.addEventListener('click', () => this.select(tab));
    return btn;
  }
}

/** The tab an address hash names; anything unknown means Play. */
export function tabFromHash(hash: string): TabId {
  return hash === HASHES.leaderboards ? 'leaderboards' : 'play';
}
