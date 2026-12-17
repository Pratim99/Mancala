/**
 * Every material used by the 3D board, created once and shared between
 * meshes. Physically based (MeshStandard / MeshPhysical) so the oiled walnut,
 * lacquer, enamel, gold, brass and glossy beads respond to the scene lighting
 * and the room environment reflections.
 */
import {
  Color, DoubleSide, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Vector2, type Texture,
} from 'three';
import { BOARD_HALF, GRID_HALF } from './layout';
import { contactShadowTexture, ringTextures } from './textures';
import { turnedCupMaps, walnutMaps } from './walnut';

/** The shared material set. */
export interface BoardMaterials {
  /** Oiled walnut for the slab (top carries the mitred frame and engraved coordinates). */
  walnut: MeshPhysicalMaterial;
  /** Turned walnut for the inside of the carved cups (concentric lathe rings). */
  cupWood: MeshStandardMaterial;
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
  const wood = walnutMaps();
  for (const tex of [wood.map, wood.normalMap, wood.roughnessMap]) fitToSquare(tex, BOARD_HALF);
  const turned = turnedCupMaps();
  const ring = ringTextures();
  fitToSquare(ring.map, GRID_HALF);
  fitToSquare(ring.props, GRID_HALF);

  return {
    // Oiled finish: satin rather than glossy, so only a thin, soft clearcoat on top of the wood.
    walnut: new MeshPhysicalMaterial({
      ...wood, normalScale: new Vector2(0.6, 0.6), roughness: 1,
      clearcoat: 0.22, clearcoatRoughness: 0.34,
    }),
    // Inside the cups: matte turned walnut, with the same satin oil as the slab.
    cupWood: new MeshStandardMaterial({
      ...turned, normalScale: new Vector2(0.6, 0.6), roughness: 1, side: DoubleSide,
    }),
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
