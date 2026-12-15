/**
 * The game's gold wordmark: the name set in the panel's serif, filled with a
 * brushed-gold gradient and underlined by a trail of beads that shrink from
 * left to right, like a stack being sown along a line. Pure SVG, so it stays
 * crisp at any size and needs no image files.
 */
import { GAME_NAME } from '../brand';
import { svgEl } from './dom';

/** Gold stops shared by the lettering and the beads (match the theme's gold-hi, gold and gold-lo). */
const GOLD_STOPS: [offset: string, color: string][] = [
  ['0%', '#f8dd96'],
  ['55%', '#e2b65a'],
  ['100%', '#8f6820'],
];

/** Bead radii for the sowing trail under the name, largest first. */
const TRAIL_RADII = [5.5, 4.6, 3.8, 3.1, 2.5];

/** Horizontal gap between neighbouring bead centres in the trail. */
const TRAIL_STEP = 15;

/** Counter that keeps gradient ids unique if the wordmark is drawn more than once. */
let instances = 0;

/**
 * Builds the wordmark as an <svg> element. It is a labelled image, so screen
 * readers announce the game's name once rather than reading the SVG parts.
 */
export function createWordmark(): SVGSVGElement {
  const id = `sown-gold-${instances++}`;
  const svg = svgEl('svg', {
    viewBox: '0 0 220 92',
    role: 'img',
    'aria-label': GAME_NAME,
    class: 'mx-auto block h-[88px] w-auto drop-shadow-[0_2px_2px_rgb(0_0_0/0.6)]',
  });

  const defs = svgEl('defs', {}, svg);
  const gradient = svgEl('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  for (const [offset, color] of GOLD_STOPS) svgEl('stop', { offset, 'stop-color': color }, gradient);

  const word = svgEl('text', {
    x: 110,
    y: 62,
    'text-anchor': 'middle',
    fill: `url(#${id})`,
    stroke: '#5a3e12',
    'stroke-width': 0.6,
    'font-family': 'var(--font-serif)',
    'font-size': 64,
    'letter-spacing': 6,
    'aria-hidden': 'true',
  }, svg);
  word.textContent = GAME_NAME;

  drawTrail(svg, id);
  return svg;
}

/** Draws the row of shrinking gold beads centred under the name. */
function drawTrail(svg: SVGSVGElement, gradientId: string): void {
  const width = (TRAIL_RADII.length - 1) * TRAIL_STEP;
  const startX = 110 - width / 2;
  const group = svgEl('g', { 'aria-hidden': 'true' }, svg);
  svgEl('line', {
    x1: startX - 20, y1: 80, x2: startX + width + 20, y2: 80,
    stroke: '#e2b65a', 'stroke-opacity': 0.35, 'stroke-width': 1, 'stroke-dasharray': '3 3',
  }, group);
  TRAIL_RADII.forEach((r, i) => {
    svgEl('circle', {
      cx: startX + i * TRAIL_STEP, cy: 80, r,
      fill: `url(#${gradientId})`, stroke: '#5a3e12', 'stroke-width': 0.6,
    }, group);
  });
}
