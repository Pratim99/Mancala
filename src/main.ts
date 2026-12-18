/**
 * Entry point (website and mobile app): loads the stylesheet and mounts the game controller
 * onto the top bar, board, board-toolbar and panel containers declared in index.html.
 * On the website it registers the offline service worker; in the app it sets up the
 * phone shell (status bar, splash screen, back button) instead.
 * Only the flat board and the panel load here; the 3D board arrives later as
 * a separate chunk (see ui/board/BoardSwitcher).
 */
import './styles/main.css';
import { byId } from './ui/dom';
import { GameController } from './ui/GameController';
import { isNativeApp } from './platform/app';
import { registerServiceWorker } from './platform/serviceWorker';

/** Creates the game, then sets up the website's or the app's extras. */
function start(): void {
  new GameController({ header: byId('topbar'), board: byId('board'), boardTools: byId('board-tools'), panel: byId('panel') });
  if (isNativeApp()) void import('./platform/nativeShell').then((shell) => shell.setupNativeShell());
  else registerServiceWorker();
}

start();
