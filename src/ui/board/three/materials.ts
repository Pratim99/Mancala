/**
 * Every material used by the 3D board, created once and shared between
 * meshes. Physically based (MeshStandard / MeshPhysical) so the walnut
 * varnish, felt sheen, gold and glossy beads respond to the scene lighting
 * and the room environment reflections.
 */
import {
  Color, DoubleSide, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Vector2, type Texture,
} from 'three';
import { BOARD_HALF, GRID_HALF } from './layout';
import { contactShadowTexture, feltFuzzTexture, feltRingTextures } from './textures';
import { walnutMaps } from './walnut';

/** The shared material set. */
export interface BoardMaterials {
  /** Oiled walnut for the slab (top carries the engraved coordinates). */
  walnut: MeshPhysicalMaterial;
  /** Matte walnut for the inside of the carved cups. */
  cupWood: MeshStandardMaterial;
  /** Royal-blue felt with gold embroidery for the entry ring. */
  feltRing: MeshPhysicalMaterial;
  /** Crimson felt lining the four outer wells. */
  feltCrimson: MeshPhysicalMaterial;
  /** Emerald felt lining the four inner wells. */
  feltEmerald: MeshPhysicalMaterial;
  /** Polished gold for well rims and the direction arrows. */
  gold: MeshStandardMaterial;
  /** Glossy beads; colour comes from per-instance colours. */
  bead: MeshPhysicalMaterial;
  /** Translucent beads for sow previews. */
  ghostBead: MeshPhysicalMaterial;
  /** Soft shadow under the board. */
  contactShadow: MeshBasicMaterial;
}

/** Bead colours, indexed by player (Dark, Light). */
export const BEAD_COLORS: readonly [Color, Color] = [new Color('#1b1d26'), new Color('#f1e8d4')];

/**
 * Points a texture that was painted over a square of `2 * half` world units
 * at shape-space UVs (ExtrudeGeometry / ShapeGeometry use raw x/y as UVs).
 */
function fitToSquare(tex: Texture, half: number): void {
  tex.repeat.set(1 / (2 * half), 1 / (2 * half));
  tex.offset.set(0.5, 0.5);
}

/** Creates a felt material in `color` with a sheen, using the shared fuzz texture. */
function felt(color: string, fuzz: Texture): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({
    color, map: fuzz, roughness: 0.95, sheen: 1, sheenRoughness: 0.6, sheenColor: new Color(color).lerp(new Color('#ffffff'), 0.35),
    side: DoubleSide,
  });
}

/** Paints the textures and builds every material. Call once per 3D board. */
export function createMaterials(): BoardMaterials {
  const wood = walnutMaps();
  for (const tex of [wood.map, wood.normalMap, wood.roughnessMap]) fitToSquare(tex, BOARD_HALF);
  const ring = feltRingTextures();
  fitToSquare(ring.map, GRID_HALF);
  fitToSquare(ring.props, GRID_HALF);
  const fuzz = feltFuzzTexture();
  fuzz.repeat.set(3, 3);

  return {
    // Oiled finish: satin rather than glossy, so only a thin, soft clearcoat on top of the wood.
    walnut: new MeshPhysicalMaterial({
      ...wood, normalScale: new Vector2(0.7, 0.7), roughness: 1,
      clearcoat: 0.18, clearcoatRoughness: 0.38,
    }),
    // Inside the cups: the same walnut, a shade lighter (end grain catches more light) and matte.
    cupWood: new MeshStandardMaterial({
      ...wood, normalScale: new Vector2(0.5, 0.5), color: '#c9ab95', roughness: 1.15, side: DoubleSide,
    }),
    feltRing: new MeshPhysicalMaterial({
      map: ring.map, roughnessMap: ring.props, metalnessMap: ring.props, roughness: 1, metalness: 1,
      sheen: 0.35, sheenRoughness: 0.7, sheenColor: new Color('#5d7be0'),
    }),
    feltCrimson: felt('#9a1a38', fuzz),
    feltEmerald: felt('#0f7653', fuzz),
    gold: new MeshStandardMaterial({ color: '#e3b55a', metalness: 1, roughness: 0.27 }),
    bead: new MeshPhysicalMaterial({ roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.6 }),
    ghostBead: new MeshPhysicalMaterial({
      roughness: 0.3, transparent: true, opacity: 0.5, depthWrite: false,
    }),
    contactShadow: new MeshBasicMaterial({ map: contactShadowTexture(), transparent: true, depthWrite: false }),
  };
}

/** Frees every texture and material in the set (called when the 3D board is torn down). */
export function disposeMaterials(m: BoardMaterials): void {
  for (const mat of Object.values(m)) {
    for (const value of Object.values(mat)) {
      if (value && typeof value === 'object' && 'isTexture' in value) (value as Texture).dispose();
    }
    mat.dispose();
  }
}
