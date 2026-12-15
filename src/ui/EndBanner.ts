/**
 * End-of-game banner: a modal card over the board naming the winner and the
 * reason (wells, squares, beads or draw), with "Play again" and a button to
 * dismiss it and study the final position.
 */
import { htmlEl } from './dom';

/** Shows and hides the end-of-game modal. */
export class EndBanner {
  private readonly root: HTMLElement;
  private readonly title: HTMLElement;
  private readonly detail: HTMLElement;

  /** Builds the (hidden) banner inside `container`; `onPlayAgain` starts a new game. */
  constructor(container: HTMLElement, onPlayAgain: () => void) {
    this.title = htmlEl('h2', { id: 'end-title' });
    this.detail = htmlEl('p', { class: 'end-detail' });
    const again = htmlEl('button', { type: 'button', class: 'btn btn-gold' }, ['Play again']);
    const view = htmlEl('button', { type: 'button', class: 'btn' }, ['View board']);
    again.addEventListener('click', () => {
      this.hide();
      onPlayAgain();
    });
    view.addEventListener('click', () => this.hide());
    this.root = htmlEl('div', { class: 'end-banner', role: 'dialog', 'aria-labelledby': 'end-title', hidden: '' }, [
      htmlEl('div', { class: 'end-card' }, [
        htmlEl('div', { class: 'end-ornament', 'aria-hidden': 'true' }, ['❦']),
        this.title,
        this.detail,
        htmlEl('div', { class: 'button-row' }, [again, view]),
      ]),
    ]);
    container.appendChild(this.root);
  }

  /** Displays the banner with the given headline and explanation. */
  show(title: string, detail: string): void {
    this.title.textContent = title;
    this.detail.textContent = detail;
    this.root.hidden = false;
  }

  /** Hides the banner. */
  hide(): void {
    this.root.hidden = true;
  }
}
