/**
 * The small toolbar under the board: a "3D / Simple" board switch, a
 * "Top view / Tilted view" camera button for the 3D board, and a status note
 * (shown while the 3D board loads or after it falls back). Styled with
 * Tailwind utilities; it raises intents and never touches the boards itself.
 */
import { htmlEl } from '../dom';
import type { BoardMode } from './BoardSwitcher';
import type { ViewPreset } from './three/cameraRig';

/** What the toolbar shows. */
export interface ToolbarModel {
  mode: BoardMode;
  /** False when WebGL is missing; the 3D button is then disabled. */
  can3d: boolean;
  view: ViewPreset;
  /** True once the 3D board has finished loading. */
  ready: boolean;
}

/** Actions the toolbar can request. */
export interface ToolbarHandlers {
  onMode(mode: BoardMode): void;
  onToggleView(): void;
}

/** Shared classes for the toolbar's segmented buttons. */
const SEG = 'px-3 py-1.5 text-sm transition-colors duration-150 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 '
  + 'text-ink-dim hover:text-ink aria-pressed:bg-royal aria-pressed:text-white aria-pressed:shadow-inner focus-visible:outline-2 focus-visible:outline-gold-hi';

/** Renders the toolbar into a host element. */
export class ViewToolbar {
  private readonly btn3d: HTMLButtonElement;
  private readonly btnFlat: HTMLButtonElement;
  private readonly btnView: HTMLButtonElement;
  private readonly status: HTMLElement;

  /** Builds the toolbar inside `host` and wires its buttons to `handlers`. */
  constructor(host: HTMLElement, handlers: ToolbarHandlers) {
    this.btn3d = htmlEl('button', { type: 'button', class: SEG, title: 'Walnut board in 3D' }, ['3D']);
    this.btnFlat = htmlEl('button', { type: 'button', class: `${SEG} border-l border-gold/30`, title: 'Flat board: lighter, and best for screen readers' }, ['Simple']);
    this.btnView = htmlEl('button', {
      type: 'button',
      class: 'btn-ghost text-sm',
      title: 'Switch between looking straight down and a tilted table view',
    }, ['Top view']);
    this.status = htmlEl('span', { class: 'text-xs italic text-ink-faint animate-pulse', 'aria-live': 'polite' });
    this.btn3d.addEventListener('click', () => handlers.onMode('3d'));
    this.btnFlat.addEventListener('click', () => handlers.onMode('flat'));
    this.btnView.addEventListener('click', () => handlers.onToggleView());
    host.append(htmlEl('div', { class: 'flex flex-wrap items-center gap-3' }, [
      htmlEl('div', {
        class: 'inline-flex overflow-hidden rounded-lg border border-gold/45 bg-walnut-900/70 shadow-md backdrop-blur',
        role: 'group',
        'aria-label': 'Board style',
      }, [this.btn3d, this.btnFlat]),
      this.btnView,
      this.status,
    ]));
  }

  /** Updates pressed states, labels and availability from `model`. */
  render(model: ToolbarModel): void {
    this.btn3d.disabled = !model.can3d;
    this.btn3d.setAttribute('aria-pressed', String(model.mode === '3d'));
    this.btnFlat.setAttribute('aria-pressed', String(model.mode === 'flat'));
    this.btnView.hidden = model.mode !== '3d' || !model.ready;
    this.btnView.textContent = model.view === 'top' ? 'Tilted view' : 'Top view';
  }

  /** Shows a short status note, or hides it when `text` is null. */
  setStatus(text: string | null): void {
    this.status.textContent = text ?? '';
    this.status.hidden = text === null;
    this.status.classList.toggle('animate-pulse', text !== null && text.endsWith('…'));
  }
}
