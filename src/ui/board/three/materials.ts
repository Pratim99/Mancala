/**
 * Every material used by the 3D board, created once and shared between
 * meshes. Physically based (MeshStandard / MeshPhysical) so the black lacquer,
 * lacquer, enamel, gold, brass and glossy beads respond to the scene lighting
 * and the room environment reflections.
 */
import {
  Color, DoubleSide, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Vector2, type Texture,
} from 'three';
import { BOARD_HALF, GRID_HALF } from './layout';
import { contactShadowTexture, ringTextures } from './textures';
import { slabMaps } from './slab';

/** The shared material set. */
export interface BoardMaterials {
  /** Satin black lacquer for the slab (its top carries the engraved gold coordinates). */
  slab: MeshPhysicalMaterial;
  /** Black lacquer for the inside of the carved cups, a little more matte than the top. */
  cupBlack: MeshStandardMaterial;
  /** Royal-blue lacquer with gold inlay for the entry ring. */
  ringLacquer: MeshPhysicalMaterial;
  /** Crimson enamel lining the four outer wells. */
  enamelCrimson: MeshPhysicalMaterial;
  /** Emerald enamel lining the four inner wells. */
  enamelEmerald: MeshPhysicalMaterial;
  /** Polished gold for well bezels and the direction arrows. */
  gold: MeshStandardMaterial;
  /** Polished brass for the rims of the cups set into the entry ring. */
  brass: MeshStandardMaterial;
  /** Darker, satin brass for the inside of those cups, so they read as hollows. */
  brassDish: MeshStandardMaterial;
  /** Glossy beads; colour comes from per-instance colours. */
  bead: MeshPhysicalMaterial;
  /** Translucent beads for sow previews. */
  ghostBead: MeshPhysicalMaterial;
  /** Soft shadow under the board. */
  contactShadow: MeshBasicMaterial;
}

/** Bead colours, indexed by player (Dark, Light). Dark is a deep gunmetal so it still shows on the black board. */
export const BEAD_COLORS: readonly [Color, Color] = [new Color('#2e3240'), new Color('#f1e8d4')];

/**
 * Points a texture that was painted over a square of `2 * half` world units
 * at shape-space UVs (ExtrudeGeometry / ShapeGeometry use raw x/y as UVs).
 */
function fitToSquare(tex: Texture, half: number): void {
  tex.repeat.set(1 / (2 * half), 1 / (2 * half));
  tex.offset.set(0.5, 0.5);
}

/**
 * Creates a vitreous enamel in `color`: deep, saturated colour under a
 * mirror-like clear glaze, so the wells shine like the cabochons in the
 * reference art while staying cups that beads can be sown into.
 */
function enamel(color: string): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({
    color, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.5, side: DoubleSide,
  });
}

/** Paints the textures and builds every material. Call once per 3D board. */
export function createMaterials(): BoardMaterials {
  const slab = slabMaps();
  for (const tex of [slab.map, slab.normalMap, slab.roughnessMap]) fitToSquare(tex, BOARD_HALF);
  const ring = ringTextures();
  fitToSquare(ring.map, GRID_HALF);
  fitToSquare(ring.props, GRID_HALF);

  return {
    // Satin black lacquer under a thin clearcoat, so the board catches soft reflections.
    slab: new MeshPhysicalMaterial({
      ...slab, normalScale: new Vector2(0.6, 0.6), roughness: 1,
      clearcoat: 0.5, clearcoatRoughness: 0.22,
    }),
    // Inside the cups: the same black, more matte, so the hollows read as depth.
    cupBlack: new MeshStandardMaterial({ color: '#141417', roughness: 0.55, side: DoubleSide }),
    ringLacquer: new MeshPhysicalMaterial({
      map: ring.map, roughnessMap: ring.props, metalnessMap: ring.props, roughness: 1, metalness: 1,
      clearcoat: 0.15, clearcoatRoughness: 0.25, envMapIntensity: 0.6,
    }),
    enamelCrimson: enamel('#760b17'),
    enamelEmerald: enamel('#0b6a44'),
    gold: new MeshStandardMaterial({ color: '#e3b55a', metalness: 1, roughness: 0.24 }),
    brass: new MeshStandardMaterial({ color: '#d6a650', metalness: 1, roughness: 0.26 }),
    brassDish: new MeshStandardMaterial({ color: '#6e5020', metalness: 1, roughness: 0.45, side: DoubleSide }),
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
