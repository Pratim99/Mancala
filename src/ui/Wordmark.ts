/**
 * The game's wordmark for the top bar: a small logomark (a royal-blue felt
 * cup inside a gold ring, holding one light bead, as on the board's entry
 * ring) followed by the name set in the UI typeface. The mark is inline SVG,
 * so it stays crisp at any size and needs no image files.
 */
import { GAME_NAME } from '../brand';
import { htmlEl, svgEl } from './dom';

/**
 * Builds the wordmark as an inline element. The SVG mark is decorative; the
 * visible name is real text, so screen readers announce the game's name once.
 */
export function createWordmark(): HTMLElement {
  const mark = svgEl('svg', {
    viewBox: '0 0 32 32',
    'aria-hidden': 'true',
    class: 'size-7 flex-none',
  });
  svgEl('rect', { width: 32, height: 32, rx: 9, fill: '#1d1b19' }, mark);
  svgEl('circle', { cx: 16, cy: 16, r: 10.5, fill: '#1d3b95', stroke: '#e2b65a', 'stroke-width': 1.8 }, mark);
  svgEl('circle', { cx: 16, cy: 16, r: 4.2, fill: '#f4ecd9' }, mark);

  return htmlEl('span', { class: 'inline-flex items-center gap-2.5' }, [
    mark,
    htmlEl('span', { class: 'text-[1.2rem] font-semibold tracking-[-0.02em] text-ink' }, [GAME_NAME]),
  ]);
}
