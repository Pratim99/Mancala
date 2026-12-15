/**
 * Procedural PBR walnut for the 3D board: a colour map, a normal map and a
 * roughness map painted together, so the wood reads as real oiled black
 * walnut rather than a printed pattern.
 *
 * How the wood is built (u runs along the grain, v across it):
 *  1. Growth rings: bands across v, pushed around by a smooth low-frequency
 *     warp so they drift, pinch and form the long "cathedral" arches of
 *     plain-sawn boards. Each ring fades from light earlywood into a darker,
 *     denser latewood edge.
 *  2. Fibre streaks: very fine lines along the grain (1-D noise across v,
 *     gently wandering along u), which give walnut its silky striped look.
 *  3. Colour: deep chocolate to warm umber, with a slow tonal drift and a
 *     faint purple-grey cast in the darkest streaks, like oiled walnut.
 *  4. Pores: walnut is semi-ring-porous, so short open pores are scattered
 *     along the grain, densest in the earlywood. They are darker, sit lower in
 *     the height map (so they catch light in the normal map) and are rougher.
 *  5. Finish: an oiled, satin finish. Roughness is moderate overall, a touch
 *     lower on the dense latewood, higher in the pores.
 *
 * The engraved coordinates are cut into the same height map, so they catch
 * the light like real engraving. Everything is painted once at start-up from
 * a fixed seed: no image downloads, and the board looks the same every visit.
 */
import { CanvasTexture, LinearMipmapLinearFilter, SRGBColorSpace } from 'three';
import { BOARD_HALF, GRID_HALF, colToX, rowToZ } from './layout';

/** The three maps of the walnut material. */
export interface WalnutMaps {
  map: CanvasTexture;
  normalMap: CanvasTexture;
  roughnessMap: CanvasTexture;
}

/** Field file letters for the engraved coordinates. */
const FILES = 'abcdefgh';

/** Walnut palette (sRGB 0-255): darkest latewood, mid heartwood, lightest earlywood. */
const DARK = [27, 16, 10];
const MID = [58, 36, 23];
const LIGHT = [92, 59, 37];

/** A small deterministic PRNG (mulberry32). */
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

/** Smoothstep between edges a and b. */
function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * A periodic 1-D value-noise table of `n` knots; returns a function of t
 * (any real number, period n) with smooth interpolation. Cheap enough to
 * call millions of times.
 */
function noise1(n: number, rand: () => number): (t: number) => number {
  const k = Float32Array.from({ length: n }, () => rand() * 2 - 1);
  return (t: number) => {
    const f = Math.floor(t);
    const x = t - f;
    const i = ((f % n) + n) % n;
    const s = x * x * (3 - 2 * x);
    return k[i] * (1 - s) + k[(i + 1) % n] * s;
  };
}

/**
 * A smooth 2-D warp field sampled on a coarse `g` x `g` grid of summed
 * octaves, then read back with bilinear interpolation. The coarse grid keeps
 * the per-pixel cost to a few multiplies while still giving organic shapes.
 */
function warpField(g: number, rand: () => number): (u: number, v: number) => number {
  const grid = new Float32Array(g * g);
  const octaves = [noise1(17, rand), noise1(29, rand), noise1(43, rand), noise1(61, rand)];
  for (let y = 0; y < g; y++) {
    for (let x = 0; x < g; x++) {
      const u = x / g;
      const v = y / g;
      // Rings are long along u and tight across v, so stretch the warp along u.
      grid[y * g + x] = octaves[0](u * 2.2 + octaves[1](v * 3) * 1.5) * 1.0
        + octaves[1](v * 4.5 + octaves[2](u * 3.1) * 1.2) * 0.55
        + octaves[2](u * 6 + v * 9) * 0.18
        + octaves[3](v * 13 + u * 2) * 0.08;
    }
  }
  return (u: number, v: number) => {
    const x = Math.min(g - 1.001, Math.max(0, u * (g - 1)));
    const y = Math.min(g - 1.001, Math.max(0, v * (g - 1)));
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const i = y0 * g + x0;
    const top = grid[i] * (1 - fx) + grid[i + 1] * fx;
    const bottom = grid[i + g] * (1 - fx) + grid[i + g + 1] * fx;
    return top * (1 - fy) + bottom * fy;
  };
}

/**
 * Paints the walnut maps for a square slab of 2 * BOARD_HALF world units.
 * `size` is the texture edge in pixels (1024 keeps start-up quick on phones).
 */
export function walnutMaps(size = 1024): WalnutMaps {
  const rand = rng(1907);
  const warp = warpField(96, rand);
  const fibre = noise1(997, rand);
  const fibreDrift = noise1(37, rand);
  const tone = noise1(23, rand);
  const n = size * size;
  const color = new Uint8ClampedArray(n * 4);
  const height = new Float32Array(n);
  const rough = new Float32Array(n);
  const RINGS = 42;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const w = warp(u, v);
      // 1. Growth rings: phase across the grain, bent by the warp into arches.
      const phase = v * RINGS + w * 1.7 + (u - 0.5) * (u - 0.5) * 1.6;
      const ring = phase - Math.floor(phase);
      const late = smooth(0.35, 0.9, ring) * (1 - smooth(0.9, 1, ring));
      // 2. Fibre streaks: fine lines along the grain.
      const f = fibre(v * 340 + fibreDrift(u * 4) * 5 + w * 18);
      const streak = 0.5 + 0.5 * f;
      // 3. Colour: earlywood light -> latewood dark, streaks and a slow tonal drift.
      const drift = 0.5 + 0.5 * tone(u * 3 + v * 5 + w * 2);
      let k = 0.52 - 0.26 * late + 0.3 * (streak - 0.5) + 0.22 * (drift - 0.5);
      k = Math.min(1, Math.max(0, k));
      const lo = k < 0.5 ? DARK : MID;
      const hi = k < 0.5 ? MID : LIGHT;
      const t = k < 0.5 ? k * 2 : (k - 0.5) * 2;
      const i = y * size + x;
      const purple = (1 - k) * 4;
      color[i * 4] = lo[0] + (hi[0] - lo[0]) * t + purple * 0.6;
      color[i * 4 + 1] = lo[1] + (hi[1] - lo[1]) * t;
      color[i * 4 + 2] = lo[2] + (hi[2] - lo[2]) * t + purple;
      color[i * 4 + 3] = 255;
      height[i] = 0.12 * late + 0.1 * streak;
      rough[i] = 0.5 - 0.08 * late + 0.05 * (1 - streak);
    }
  }
  addPores(color, height, rough, size, rand);

  const colorCanvas = toCanvas(size, (img) => img.data.set(color));
  engraveColor(colorCanvas);
  const heightCanvas = engraveHeight(height, size);
  const normalCanvas = normalsFrom(heightCanvas, size, 1.4);
  const roughCanvas = toCanvas(size, (img) => {
    for (let i = 0; i < n; i++) {
      const r = Math.round(Math.min(1, Math.max(0, rough[i])) * 255);
      img.data[i * 4] = r;
      img.data[i * 4 + 1] = r;
      img.data[i * 4 + 2] = r;
      img.data[i * 4 + 3] = 255;
    }
  });

  return {
    map: texture(colorCanvas, true),
    normalMap: texture(normalCanvas, false),
    roughnessMap: texture(roughCanvas, false),
  };
}

/**
 * Scatters open pores: short dark dashes along the grain, lowered in the
 * height map and rougher than the surrounding wood.
 */
function addPores(color: Uint8ClampedArray, height: Float32Array, rough: Float32Array, size: number, rand: () => number): void {
  const count = Math.round(size * size * 0.0045);
  for (let p = 0; p < count; p++) {
    const x0 = Math.floor(rand() * size);
    const y = Math.floor(rand() * size);
    const len = 2 + Math.floor(rand() * 7);
    const depth = 0.12 + rand() * 0.2;
    for (let dx = 0; dx < len; dx++) {
      const x = (x0 + dx) % size;
      const i = y * size + x;
      const fade = Math.sin((Math.PI * (dx + 0.5)) / len);
      const dark = 1 - 0.38 * fade * depth * 2;
      color[i * 4] *= dark;
      color[i * 4 + 1] *= dark;
      color[i * 4 + 2] *= dark;
      height[i] -= depth * fade;
      rough[i] = Math.max(rough[i], 0.62 + 0.15 * fade);
    }
  }
}

/** Creates a canvas of `size` pixels and fills it through `fill(imageData)`. */
function toCanvas(size: number, fill: (img: ImageData) => void): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  fill(img);
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** Converts a world X/Z on the slab to canvas pixels for a canvas of `size`. */
function slabPx(world: number, size: number): number {
  return ((world + BOARD_HALF) / (2 * BOARD_HALF)) * size;
}

/** Calls `draw(text, x, y)` for every engraved coordinate glyph, with the font set on `ctx`. */
function eachGlyph(ctx: CanvasRenderingContext2D, size: number, draw: (text: string, x: number, y: number) => void): void {
  const px = size / (2 * BOARD_HALF);
  const margin = (BOARD_HALF - GRID_HALF) / 2;
  ctx.font = `italic 600 ${Math.round(px * 0.27)}px "Palatino Linotype", Palatino, Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < 8; i++) {
    for (const edge of [-1, 1]) {
      draw(FILES[i], slabPx(colToX(i + 1), size), slabPx(edge * (GRID_HALF + margin), size));
      draw(String(8 - i), slabPx(edge * (GRID_HALF + margin), size), slabPx(rowToZ(i + 1), size));
    }
  }
}

/** Inlays the coordinates in muted gold on the colour map. */
function engraveColor(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(190, 146, 72, 0.85)';
  eachGlyph(ctx, canvas.width, (text, x, y) => ctx.fillText(text, x, y));
}

/**
 * Writes the height field to a greyscale canvas and cuts the coordinates
 * into it (black = deepest), returning the canvas.
 */
function engraveHeight(height: Float32Array, size: number): HTMLCanvasElement {
  const canvas = toCanvas(size, (img) => {
    for (let i = 0; i < height.length; i++) {
      const h = Math.round(Math.min(1, Math.max(0, 0.5 + height[i] * 0.5)) * 255);
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = h;
      img.data[i * 4 + 3] = 255;
    }
  });
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgb(20, 20, 20)';
  eachGlyph(ctx, size, (text, x, y) => ctx.fillText(text, x, y));
  return canvas;
}

/**
 * Builds a tangent-space normal map from a greyscale height canvas using
 * central differences; `strength` scales the slopes.
 */
function normalsFrom(heightCanvas: HTMLCanvasElement, size: number, strength: number): HTMLCanvasElement {
  const src = heightCanvas.getContext('2d')!.getImageData(0, 0, size, size).data;
  /** Height (0..1) at pixel (x, y), wrapping at the edges. */
  const h = (x: number, y: number): number => src[(((y + size) % size) * size + ((x + size) % size)) * 4] / 255;
  return toCanvas(size, (img) => {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = (h(x + 1, y) - h(x - 1, y)) * strength;
        // Canvas y grows downward while texture v grows upward, so flip dy.
        const dy = (h(x, y - 1) - h(x, y + 1)) * strength;
        const len = Math.hypot(dx, dy, 1);
        const i = (y * size + x) * 4;
        img.data[i] = ((-dx / len) * 0.5 + 0.5) * 255;
        img.data[i + 1] = ((-dy / len) * 0.5 + 0.5) * 255;
        img.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
        img.data[i + 3] = 255;
      }
    }
  });
}

/** Wraps a canvas as a mipmapped texture; `isColor` marks sRGB colour data. */
function texture(canvas: HTMLCanvasElement, isColor: boolean): CanvasTexture {
  const tex = new CanvasTexture(canvas);
  if (isColor) tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.anisotropy = 8;
  return tex;
}
