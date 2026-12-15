/**
 * End-of-game banner: a modal card over the board naming the winner and the
 * reason (wells, squares, beads or draw), with "Play again" and a button to
 * dismiss it and study the final position. Styled with Tailwind; it springs
 * in with Motion (or simply appears when reduced motion is requested).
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
      class: 'my-1.5 font-serif text-3xl tracking-[0.06em] text-gold-hi [font-variant:small-caps]',
    });
    this.detail = htmlEl('p', { class: 'mb-4 leading-relaxed text-[#dfe5fb]' });
    const again = htmlEl('button', { type: 'button', class: 'btn btn-gold flex-1' }, ['Play again']);
    const view = htmlEl('button', { type: 'button', class: 'btn flex-1' }, ['View board']);
    again.addEventListener('click', () => {
      this.hide();
      onPlayAgain();
    });
    view.addEventListener('click', () => this.hide());
    this.card = htmlEl('div', {
      class: 'w-[min(84%,420px)] rounded-2xl border-2 border-dashed border-gold-hi/75 bg-gradient-to-b from-royal/95 to-royal-deep/95 '
        + 'px-6 pt-5 pb-5 text-center shadow-[0_20px_50px_rgb(0_0_0/0.65)] outline outline-1 outline-offset-[5px] outline-gold-hi/35',
    }, [
      htmlEl('div', { class: 'text-2xl leading-none text-gold-hi', 'aria-hidden': 'true' }, ['❦']),
      this.title,
      this.detail,
      htmlEl('div', { class: 'flex gap-2.5' }, [again, view]),
    ]);
    this.root = htmlEl('div', {
      class: 'absolute inset-0 z-10 grid place-items-center rounded-[3%] bg-[radial-gradient(circle,rgb(8_5_3/0.45),rgb(8_5_3/0.78))]',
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
