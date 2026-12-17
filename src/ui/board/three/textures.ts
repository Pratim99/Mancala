/**
 * Procedural entry-ring and shadow textures for the 3D board, painted on
 * canvases at start-up (the black slab has its own module, slab.ts).
 *
 * Painting the lacquer and gold inlay in code means the 3D board downloads
 * no image files at all (0 KB of textures instead of the ~1-2 MB a
 * photo-scanned texture set would cost, even compressed). The trade-off
 * is a few tens of milliseconds of canvas work once, while the 2D board is
 * already on screen.
 *
 * Canvas coordinates: x grows right, y grows down, and the canvas covers a
 * square of board space described by `span` (world units). Texture UVs are
 * set up in materials.ts so that canvas top = far edge of the board (row 0).
 */
import { CanvasTexture, LinearMipmapLinearFilter, SRGBColorSpace } from 'three';
import { RING_CELLS, SIZE, colOf, rowOf } from '../../../core';
import { BRASS_CUP_RADIUS, FIELD_HALF, GRID_HALF } from './layout';

/** A small deterministic PRNG (mulberry32) so the board looks the same on every load. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Creates a square canvas of `size` pixels and returns it with its 2D context. */
function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [canvas, ctx];
}

/** Wraps a canvas as a mipmapped texture; `color` marks it as sRGB colour data. */
function toTexture(canvas: HTMLCanvasElement, color: boolean): CanvasTexture {
  const tex = new CanvasTexture(canvas);
  if (color) tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  return tex;
}

/** The two entry-ring textures: colour, and a property map (G = roughness, B = metalness). */
export interface RingTextures {
  map: CanvasTexture;
  props: CanvasTexture;
}

/** Ring palette: deep royal-blue lacquer and the gold of the inlay. */
const LACQUER = [9, 16, 66];
const GOLD = '#e2b45a';
const GOLD_SHADE = '#9c7126';

/**
 * Paints the entry ring as royal-blue lacquer inlaid with gold, like the
 * reference board: a thin solid gold line along its outer and inner edges,
 * an eight-point compass star in each corner, a soft shadow where each brass
 * cup is set in, and a faint sparkle of metallic flecks in the lacquer (the
 * lapis look). The property map makes the lacquer satin and the gold and
 * flecks metallic. The canvas covers the 10 x 10 grid (2 * GRID_HALF units).
 */
export function ringTextures(size = 2048): RingTextures {
  const [canvas, ctx] = makeCanvas(size);
  const [propCanvas, pctx] = makeCanvas(size);
  const px = size / (2 * GRID_HALF);
  /** Converts world units (relative to the grid's top-left) to canvas pixels. */
  const g = (w: number): number => w * px;
  const rand = rng(11);

  paintLacquer(ctx, size, rand);
  pctx.fillStyle = 'rgb(0, 190, 0)';
  pctx.fillRect(0, 0, size, size);
  // Metallic flecks: tiny bright specks that glint as the light moves over the ring.
  for (let i = 0, n = Math.round(size * size * 0.0012); i < n; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.6 + rand() * 0.9;
    ctx.fillStyle = `rgba(${150 + rand() * 80}, ${170 + rand() * 60}, 255, ${0.15 + rand() * 0.3})`;
    ctx.fillRect(x, y, r, r);
    pctx.fillStyle = 'rgb(0, 60, 200)';
    pctx.fillRect(x, y, r, r);
  }

  /** Fills `path` in gold on the colour map and as polished metal on the property map. */
  const gild = (path: Path2D, fill: string = GOLD): void => {
    ctx.fillStyle = fill;
    ctx.fill(path);
    pctx.fillStyle = 'rgb(0, 70, 255)';
    pctx.fill(path);
  };
  /** Strokes `path` as a gold inlay line `width` units wide. */
  const inlay = (path: Path2D, width: number): void => {
    for (const [c, p, lw] of [[ctx, GOLD, width], [pctx, 'rgb(0, 70, 255)', width]] as const) {
      c.strokeStyle = p;
      c.lineWidth = g(lw);
      c.stroke(path);
    }
  };
  /** Builds a square path from lo to hi (world units from the grid's top-left), corner radius r. */
  const square = (lo: number, hi: number, r: number): Path2D => {
    const p = new Path2D();
    p.roundRect(g(lo), g(lo), g(hi - lo), g(hi - lo), g(r));
    return p;
  };
  const span = 2 * GRID_HALF;
  const inner = GRID_HALF - FIELD_HALF;
  inlay(square(0.07, span - 0.07, 0.06), 0.028);
  inlay(square(inner - 0.07, span - inner + 0.07, 0.01), 0.028);

  for (const cell of RING_CELLS) {
    // Soft shadow where the brass cup is set into the lacquer.
    const cx = g(colOf(cell) + 0.5);
    const cy = g(rowOf(cell) + 0.5);
    const shadow = ctx.createRadialGradient(cx + g(0.02), cy + g(0.03), g(BRASS_CUP_RADIUS * 0.8), cx, cy, g(BRASS_CUP_RADIUS * 1.35));
    shadow.addColorStop(0, 'rgba(2, 4, 20, 0.7)');
    shadow.addColorStop(1, 'rgba(2, 4, 20, 0)');
    ctx.fillStyle = shadow;
    ctx.fillRect(cx - g(0.5), cy - g(0.5), g(1), g(1));
  }
  for (const [r, c] of [[0, 0], [0, SIZE - 1], [SIZE - 1, 0], [SIZE - 1, SIZE - 1]]) {
    drawCompassStar(g(c + 0.5), g(r + 0.5), px, gild, inlay);
  }

  return { map: toTexture(canvas, true), props: toTexture(propCanvas, false) };
}

/**
 * Fills the canvas with the royal-blue lacquer: the base colour with a slow,
 * cloudy variation in depth so the ring does not look like flat paint.
 */
function paintLacquer(ctx: CanvasRenderingContext2D, size: number, rand: () => number): void {
  ctx.fillStyle = `rgb(${LACQUER.join(',')})`;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 90; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = size * (0.03 + rand() * 0.08);
    const cloud = ctx.createRadialGradient(x, y, 0, x, y, r);
    const tone = rand() < 0.5 ? '6, 10, 40' : '60, 80, 170';
    cloud.addColorStop(0, `rgba(${tone}, 0.12)`);
    cloud.addColorStop(1, `rgba(${tone}, 0)`);
    ctx.fillStyle = cloud;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
}

/**
 * Inlays an eight-point compass star centred at canvas point (x, y): four
 * long and four short points, each split into a light and a shaded half so
 * it reads as a faceted, raised piece of gold, inside a thin gold circle.
 */
function drawCompassStar(
  x: number, y: number, px: number,
  gild: (p: Path2D, fill?: string) => void, inlay: (p: Path2D, width: number) => void,
): void {
  const circle = new Path2D();
  circle.arc(x, y, px * 0.24, 0, Math.PI * 2);
  inlay(circle, 0.012);
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 - Math.PI / 2;
    const len = px * (i % 2 === 0 ? 0.36 : 0.22);
    const waist = px * 0.055;
    const tip = [x + Math.cos(a) * len, y + Math.sin(a) * len];
    for (const side of [-1, 1]) {
      const b = a + side * (Math.PI / 4);
      const half = new Path2D();
      half.moveTo(x, y);
      half.lineTo(tip[0], tip[1]);
      half.lineTo(x + Math.cos(b) * waist, y + Math.sin(b) * waist);
      half.closePath();
      gild(half, side < 0 ? GOLD : GOLD_SHADE);
    }
  }
}

/**
 * Paints a soft round shadow (dark centre fading to transparent) that sits
 * under the board so it looks grounded on the page.
 */
export function contactShadowTexture(): CanvasTexture {
  const [canvas, ctx] = makeCanvas(256);
  const grad = ctx.createRadialGradient(128, 128, 30, 128, 128, 128);
  grad.addColorStop(0, 'rgba(0,0,0,0.75)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.45)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  return toTexture(canvas, true);
}
