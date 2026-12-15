/**
 * Procedural felt, embroidery and shadow textures for the 3D board, painted
 * on canvases at start-up (the walnut has its own module, walnut.ts).
 *
 * Painting the felt and embroidery in code means the 3D board
 * downloads no image files at all (0 KB of textures instead of the ~1-2 MB a
 * photo-scanned walnut/felt set would cost, even compressed). The trade-off
 * is a few tens of milliseconds of canvas work once, while the 2D board is
 * already on screen.
 *
 * Canvas coordinates: x grows right, y grows down, and the canvas covers a
 * square of board space described by `span` (world units). Texture UVs are
 * set up in materials.ts so that canvas top = far edge of the board (row 0).
 */
import { CanvasTexture, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace } from 'three';
import { RING_CELLS, SIZE, colOf, rowOf } from '../../../core';
import { FIELD_HALF, GRID_HALF, RING_SPOT_RADIUS } from './layout';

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

/**
 * Paints a tileable fuzz pattern (grey speckle) used as the base of every
 * felt surface. Small, so it is cheap to generate and repeat.
 */
function fuzzPattern(ctx: CanvasRenderingContext2D, seed: number): CanvasPattern {
  const [tile, t] = makeCanvas(128);
  const rand = rng(seed);
  const img = t.createImageData(128, 128);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 200 + rand() * 55;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  t.putImageData(img, 0, 0);
  t.globalAlpha = 0.25;
  t.strokeStyle = '#ffffff';
  for (let i = 0; i < 260; i++) {
    const x = rand() * 128;
    const y = rand() * 128;
    const a = rand() * Math.PI;
    t.beginPath();
    t.moveTo(x, y);
    t.lineTo(x + Math.cos(a) * 3, y + Math.sin(a) * 3);
    t.stroke();
  }
  const pattern = ctx.createPattern(tile, 'repeat');
  if (!pattern) throw new Error('Pattern unavailable');
  return pattern;
}

/** A neutral, tileable felt texture tinted by the material colour (used for the wells). */
export function feltFuzzTexture(): CanvasTexture {
  const [canvas, ctx] = makeCanvas(256);
  ctx.fillStyle = fuzzPattern(ctx, 3);
  ctx.fillRect(0, 0, 256, 256);
  const tex = toTexture(canvas, true);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  return tex;
}

/** The two felt-ring textures: colour, and a property map (G = roughness, B = metalness). */
export interface FeltRingTextures {
  map: CanvasTexture;
  props: CanvasTexture;
}

/**
 * Paints the royal-blue felt ring with its gold embroidery: two stitched
 * lines along the outer edge, one along the inner edge, a stitched dimple on
 * every ring cell and a rosette in each corner. The property map marks the
 * thread as shiny metal so it catches the light like gold embroidery.
 * The canvas covers the 10 x 10 grid (2 * GRID_HALF world units).
 */
export function feltRingTextures(size = 2048): FeltRingTextures {
  const [canvas, ctx] = makeCanvas(size);
  const [propCanvas, pctx] = makeCanvas(size);
  const px = size / (2 * GRID_HALF);

  // Felt base: fuzz pattern multiplied by royal blue.
  ctx.fillStyle = fuzzPattern(ctx, 11);
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = '#18348f';
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'source-over';
  pctx.fillStyle = 'rgb(0, 245, 0)';
  pctx.fillRect(0, 0, size, size);

  /** Converts world units (relative to the grid's top-left) to canvas pixels. */
  const g = (w: number): number => w * px;
  /** Strokes the same path as a gold thread on the colour map and as metal on the property map. */
  const thread = (path: Path2D, width: number, dash: number[]): void => {
    ctx.save();
    ctx.setLineDash(dash.map(g));
    ctx.lineCap = 'round';
    ctx.translate(g(0.008), g(0.014));
    ctx.strokeStyle = 'rgba(2, 6, 23, 0.55)';
    ctx.lineWidth = g(width * 1.45);
    ctx.stroke(path);
    ctx.restore();
    ctx.save();
    ctx.setLineDash(dash.map(g));
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#e9bf5f';
    ctx.lineWidth = g(width);
    ctx.stroke(path);
    ctx.restore();
    pctx.save();
    pctx.setLineDash(dash.map(g));
    pctx.lineCap = 'round';
    pctx.strokeStyle = 'rgb(0, 110, 170)';
    pctx.lineWidth = g(width);
    pctx.stroke(path);
    pctx.restore();
  };
  /** Builds a rounded-rectangle path inset `inset` units from the square [lo, hi]. */
  const rect = (lo: number, hi: number, r: number): Path2D => {
    const p = new Path2D();
    p.roundRect(g(lo), g(lo), g(hi - lo), g(hi - lo), g(r));
    return p;
  };
  const span = 2 * GRID_HALF;
  const inner = GRID_HALF - FIELD_HALF;
  thread(rect(0.09, span - 0.09, 0.11), 0.025, [0.08, 0.045]);
  thread(rect(0.15, span - 0.15, 0.08), 0.025, [0.08, 0.045]);
  thread(rect(inner - 0.09, span - inner + 0.09, 0.03), 0.025, [0.08, 0.045]);

  for (const cell of RING_CELLS) {
    const cx = colOf(cell) + 0.5;
    const cy = rowOf(cell) + 0.5;
    // A darker, slightly shadowed dimple where beads rest.
    const grad = ctx.createRadialGradient(g(cx - 0.05), g(cy - 0.07), 0, g(cx), g(cy), g(RING_SPOT_RADIUS));
    grad.addColorStop(0, 'rgba(8, 18, 60, 0.55)');
    grad.addColorStop(0.75, 'rgba(10, 22, 70, 0.35)');
    grad.addColorStop(1, 'rgba(10, 22, 70, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(g(cx), g(cy), g(RING_SPOT_RADIUS), 0, Math.PI * 2);
    ctx.fill();
    const circle = new Path2D();
    circle.arc(g(cx), g(cy), g(RING_SPOT_RADIUS - 0.035), 0, Math.PI * 2);
    thread(circle, 0.014, [0.03, 0.035]);
  }
  for (const [r, c] of [[0, 0], [0, SIZE - 1], [SIZE - 1, 0], [SIZE - 1, SIZE - 1]]) {
    drawRosette(g(c + 0.5), g(r + 0.5), px, thread);
  }

  const map = toTexture(canvas, true);
  const props = toTexture(propCanvas, false);
  return { map, props };
}

/** Embroiders a four-petal rosette centred at canvas point (x, y). */
function drawRosette(
  x: number, y: number, px: number, thread: (p: Path2D, width: number, dash: number[]) => void,
): void {
  const s = px / 88;
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const p = new Path2D();
    const m = new DOMMatrix().translate(x, y).rotate((a * 180) / Math.PI).scale(s);
    const petal = new Path2D('M0,-4 C6,-10 6,-20 0,-25 C-6,-20 -6,-10 0,-4 Z');
    p.addPath(petal, m);
    thread(p, 0.018, [0.034, 0.022]);
  }
  const dot = new Path2D();
  dot.arc(x, y, px * 0.03, 0, Math.PI * 2);
  thread(dot, 0.03, [1, 0]);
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
