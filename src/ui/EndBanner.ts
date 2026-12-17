/**
 * End-of-game banner: a modal card over the board naming the winner and the
 * reason (wells, squares, beads or draw), with "Play again" and a button to
 * dismiss it and study the final position. A frosted card over a blurred
 * board, styled with Tailwind; it springs in with Motion (or simply appears when reduced motion is requested).
 */
import { animateEl } from './board/motion';
import { htmlEl } from './dom';

/** Shows and hides the end-of-game modal. */
export class EndBanner {
  private readonly root: HTMLElement;
  private readonly card: HTMLElement;
  private readonly title: HTMLElement;
  private readonly detail: HTMLElement;

  /** Builds the (hidden) banner inside `container`; `onPlayAgain` starts a new game. */
  constructor(container: HTMLElement, onPlayAgain: () => void) {
    this.title = htmlEl('h2', {
      id: 'end-title',
      class: 'mt-4 mb-2 text-2xl font-semibold tracking-[-0.01em] text-ink',
    });
    this.detail = htmlEl('p', { class: 'mb-6 text-[0.95rem] leading-relaxed text-ink-dim' });
    const again = htmlEl('button', { type: 'button', class: 'btn btn-gold flex-1' }, ['Play again']);
    const view = htmlEl('button', { type: 'button', class: 'btn flex-1' }, ['View board']);
    again.addEventListener('click', () => {
      this.hide();
      onPlayAgain();
    });
    view.addEventListener('click', () => this.hide());
    this.card = htmlEl('div', {
      class: 'w-[min(86%,400px)] rounded-3xl border border-white/10 bg-surface/90 p-6 text-center '
        + 'shadow-[0_30px_80px_-20px_rgb(0_0_0/0.8)] backdrop-blur-xl',
    }, [
      htmlEl('div', {
        class: 'mx-auto grid size-12 place-items-center rounded-2xl bg-gold/15 ring-1 ring-gold/30',
        'aria-hidden': 'true',
      }, [htmlEl('span', { class: 'size-4 rounded-full bg-gold shadow-[0_0_16px_rgb(226_182_90/0.8)]' })]),
      this.title,
      this.detail,
      htmlEl('div', { class: 'flex gap-3' }, [again, view]),
    ]);
    this.root = htmlEl('div', {
      class: 'absolute inset-0 z-10 grid place-items-center rounded-[3%] bg-black/45 backdrop-blur-[3px]',
      role: 'dialog',
      'aria-labelledby': 'end-title',
      hidden: '',
    }, [this.card]);
    container.appendChild(this.root);
  }

  /** Displays the banner with the given headline and explanation. */
  show(title: string, detail: string): void {
    this.title.textContent = title;
    this.detail.textContent = detail;
    this.root.hidden = false;
    void animateEl(this.root, { opacity: [0, 1] }, { duration: 0.3 });
    void animateEl(this.card, { transform: ['translateY(18px) scale(0.94)', 'none'] }, { duration: 0.5, ease: [0.34, 1.4, 0.64, 1] });
  }

  /** Hides the banner. */
  hide(): void {
    this.root.hidden = true;
  }
}
