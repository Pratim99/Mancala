/**
 * Small camera-facing text labels (count badges on big stacks, step numbers
 * on sow previews, the "=" mark on tied wells), drawn as sprites with canvas
 * textures. Each distinct label is painted once and its material is cached,
 * so redrawing the board never repaints canvases.
 */
import { CanvasTexture, SRGBColorSpace, Sprite, SpriteMaterial } from 'three';

/** Visual style of a label. */
export type LabelStyle = 'dark' | 'light' | 'gold';

/** Fill, text and border colours per style. */
const STYLES: Record<LabelStyle, { fill: string; text: string; edge: string }> = {
  dark: { fill: '#111116', text: '#f3e7c9', edge: '#e2b65a' },
  light: { fill: '#f6efe0', text: '#20160e', edge: '#e2b65a' },
  gold: { fill: 'rgba(26, 14, 5, 0.82)', text: '#ffe7a3', edge: '#ffe7a3' },
};

/** Caches one sprite material per (style, text) pair and hands out sprites using them. */
export class LabelFactory {
  private readonly cache = new Map<string, SpriteMaterial>();

  /** Returns a new sprite showing `text` in `style`, `height` world units tall. */
  make(text: string, style: LabelStyle, height: number): Sprite {
    const mat = this.material(text, style);
    const sprite = new Sprite(mat);
    const aspect = (mat.map!.image as HTMLCanvasElement).width / (mat.map!.image as HTMLCanvasElement).height;
    sprite.scale.set(height * aspect, height, 1);
    sprite.renderOrder = 10;
    return sprite;
  }

  /** Returns the cached material for a label, painting its canvas on first use. */
  private material(text: string, style: LabelStyle): SpriteMaterial {
    const key = `${style}:${text}`;
    let mat = this.cache.get(key);
    if (!mat) {
      mat = new SpriteMaterial({ map: paintPill(text, style), depthTest: false, transparent: true });
      this.cache.set(key, mat);
    }
    return mat;
  }

  /** Frees every cached texture and material. */
  dispose(): void {
    for (const mat of this.cache.values()) {
      mat.map?.dispose();
      mat.dispose();
    }
    this.cache.clear();
  }
}

/** Paints a rounded "pill" with centred text onto a fresh canvas texture. */
function paintPill(text: string, style: LabelStyle): CanvasTexture {
  const s = STYLES[style];
  const h = 64;
  const w = Math.max(h, 26 + text.length * 30);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.beginPath();
  ctx.roundRect(3, 3, w - 6, h - 6, (h - 6) / 2);
  ctx.fillStyle = s.fill;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = s.edge;
  ctx.stroke();
  ctx.fillStyle = s.text;
  ctx.font = 'bold 40px "Palatino Linotype", Palatino, Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 2);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}
