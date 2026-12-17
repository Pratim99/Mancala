/**
 * Procedural PBR maps for the black board: a colour map, a normal map and a
 * roughness map painted together, so the slab reads as satin black lacquer
 * rather than flat paint.
 *
 * How the surface is built:
 *  1. Colour: a near-black base with a very faint, slow tonal drift, so large
 *     areas are not perfectly uniform (real lacquer never is).
 *  2. Finish: satin. Roughness is moderate, with a fine speckle so highlights
 *     spread softly instead of forming a perfect mirror.
 *  3. Coordinates: the file letters and rank numbers are cut into the height
 *     map (so they catch the light like engraving) and inlaid in gold on the
 *     colour map.
 *
 * Everything is painted once at start-up from a fixed seed: no image
 * downloads, and the board looks the same every visit.
 */
import { CanvasTexture, LinearMipmapLinearFilter, SRGBColorSpace } from 'three';
import { BOARD_HALF, GRID_HALF, colToX, rowToZ } from './layout';

/** The three maps of the black slab material. */
export interface SlabMaps {
  map: CanvasTexture;
  normalMap: CanvasTexture;
  roughnessMap: CanvasTexture;
}

/** Field file letters for the engraved coordinates. */
const FILES = 'abcdefgh';

/** Base colour of the lacquer (sRGB 0-255). */
const BLACK = [17, 17, 20];

/**
 * Paints the slab maps for a square of 2 * BOARD_HALF world units.
 * `size` is the texture edge in pixels (1024 keeps start-up quick on phones).
 */
export function slabMaps(size = 1024): SlabMaps {
  const rand = rng(1907);
  const n = size * size;
  const color = new Uint8ClampedArray(n * 4);
  const height = new Float32Array(n);
  const rough = new Float32Array(n);
  // A coarse grid of random tones, read back bilinearly, gives the slow drift.
  const G = 9;
  const tones = Float32Array.from({ length: G * G }, () => rand() * 2 - 1);
  for (let y = 0; y < size; y++) {
    const gy = (y / size) * (G - 1);
    const y0 = Math.min(G - 2, Math.floor(gy));
    const fy = gy - y0;
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * (G - 1);
      const x0 = Math.min(G - 2, Math.floor(gx));
      const fx = gx - x0;
      const t = (tones[y0 * G + x0] * (1 - fx) + tones[y0 * G + x0 + 1] * fx) * (1 - fy)
        + (tones[(y0 + 1) * G + x0] * (1 - fx) + tones[(y0 + 1) * G + x0 + 1] * fx) * fy;
      const i = y * size + x;
      const lift = 3 * t;
      color[i * 4] = BLACK[0] + lift;
      color[i * 4 + 1] = BLACK[1] + lift;
      color[i * 4 + 2] = BLACK[2] + lift;
      color[i * 4 + 3] = 255;
      height[i] = 0;
      rough[i] = 0.34 + 0.08 * rand();
    }
  }

  const colorCanvas = toCanvas(size, (img) => img.data.set(color));
  engraveColor(colorCanvas);
  const heightCanvas = engraveHeight(height, size);
  const normalCanvas = normalsFrom(heightCanvas, size, 1.4);
  const roughCanvas = toCanvas(size, (img) => {
    for (let i = 0; i < n; i++) {
      const r = Math.round(rough[i] * 255);
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = r;
      img.data[i * 4 + 3] = 255;
    }
  });

  return {
    map: texture(colorCanvas, true),
    normalMap: texture(normalCanvas, false),
    roughnessMap: texture(roughCanvas, false),
  };
}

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
  ctx.font = `500 ${Math.round(px * 0.27)}px "Palatino Linotype", Palatino, Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < 8; i++) {
    for (const edge of [-1, 1]) {
      draw(FILES[i], slabPx(colToX(i + 1), size), slabPx(edge * (GRID_HALF + margin), size));
      draw(String(8 - i), slabPx(edge * (GRID_HALF + margin), size), slabPx(rowToZ(i + 1), size));
    }
  }
}

/** Inlays the coordinates in gold on the colour map. */
function engraveColor(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(226, 180, 98, 0.95)';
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
