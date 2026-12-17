/**
 * Browser entry point: loads the stylesheet and mounts the game controller
 * onto the top bar, board, board-toolbar and panel containers declared in index.html.
 * Only the flat board and the panel load here; the 3D board arrives later as
 * a separate chunk (see ui/board/BoardSwitcher).
 */
import './styles/main.css';
import { byId } from './ui/dom';
import { GameController } from './ui/GameController';

/** Creates the game once the DOM is ready. */
function start(): void {
  new GameController({ header: byId('topbar'), board: byId('board'), boardTools: byId('board-tools'), panel: byId('panel') });
}

start();
