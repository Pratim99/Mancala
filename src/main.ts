/**
 * Browser entry point: loads the stylesheet and mounts the game controller
 * onto the board and panel containers declared in index.html.
 */
import './styles/main.css';
import { byId } from './ui/dom';
import { GameController } from './ui/GameController';

/** Creates the game once the DOM is ready. */
function start(): void {
  new GameController({ board: byId('board'), panel: byId('panel') });
}

start();
