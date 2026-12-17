/**
 * Pure layout math for the 3D board, in world units where one grid cell is
 * 1 unit wide. No Three.js imports, so it is cheap to unit-test in Node.
 *
 * World axes: +X is to the right (columns), +Z is toward the viewer (rows grow
 * downward on screen, as in the rules engine), +Y is up. The top surface of
 * the walnut is y = 0; field cups are carved below it and the lacquered
 * entry ring is inlaid on top of it.
 *
 * All sizes are derived from the SVG geometry (board/geometry.ts) by dividing
 * by the SVG cell size, so the flat and 3D boards keep the same proportions.
 */
import { SIZE, colOf, isRing, rowOf, type Cell } from '../../../core';
import { BEAD_R, BRASS_CUP_R, CELL, CUP_R, MAX_DRAWN_BEADS, ORIGIN, RING_SPOT_R, beadOffsets } from '../geometry';

/** Half the width of the 10 x 10 grid (entry ring outer edge). */
export const GRID_HALF = SIZE / 2;

/** Half the width of the 8 x 8 field (entry ring inner edge). */
export const FIELD_HALF = GRID_HALF - 1;

/** Half the width of the whole walnut slab, including the engraved margin. */
export const BOARD_HALF = GRID_HALF + ORIGIN / CELL;

/** Corner radius of the walnut slab: small, like a mitred picture frame with eased corners. */
export const BOARD_CORNER = 10 / CELL;

/** Thickness of the walnut slab. */
export const BOARD_THICKNESS = 0.42;

/** Radius of a carved cup or well opening. */
export const CUP_RADIUS = CUP_R / CELL;

/** Depth of a carved cup below the board surface. */
export const CUP_DEPTH = 0.17;

/** Radius of the sphere whose bottom cap forms a cup (from opening radius and depth). */
export const CUP_SPHERE_R = (CUP_RADIUS ** 2 + CUP_DEPTH ** 2) / (2 * CUP_DEPTH);

/** Thickness of the lacquered entry ring inlaid on top of the wood. */
export const RING_THICKNESS = 0.03;

/** Radius of the highlight drawn around a ring cell (hover, last move, previews). */
export const RING_SPOT_RADIUS = RING_SPOT_R / CELL;

/** Outer radius of the small brass cup set into every ring cell. */
export const BRASS_CUP_RADIUS = BRASS_CUP_R / CELL;

/** Height of the brass cup's rolled rim above the ring surface. */
export const BRASS_RIM_HEIGHT = 0.035;

/**
 * Radius of one bead: a little larger than the SVG bead, because in 3D the
 * beads sit down inside the cups and would otherwise look lost in them.
 */
export const BEAD_RADIUS = (BEAD_R / CELL) * 1.15;

/**
 * True for the 32 ring cells that hold a brass cup. The four corner cells
 * carry the inlaid compass stars instead, as on the reference board; beads
 * placed there rest on the star.
 */
export function hasBrassCup(cell: Cell): boolean {
  if (!isRing(cell)) return false;
  const edge = (n: number): boolean => n === 0 || n === SIZE - 1;
  return !(edge(rowOf(cell)) && edge(colOf(cell)));
}

/** A point in world space. */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** World X of a grid column's centre. */
export function colToX(col: number): number {
  return col - GRID_HALF + 0.5;
}

/** World Z of a grid row's centre. */
export function rowToZ(row: number): number {
  return row - GRID_HALF + 0.5;
}

/** World position of a cell's centre on the playing surface (ring top for ring cells). */
export function cellToWorld(cell: Cell): Vec3 {
  return { x: colToX(colOf(cell)), y: isRing(cell) ? RING_THICKNESS : 0, z: rowToZ(rowOf(cell)) };
}

/**
 * Maps a point on the board surface back to the grid cell under it, or null
 * if it lies outside the 10 x 10 grid (on the walnut margin or off the board).
 */
export function worldToCell(x: number, z: number): Cell | null {
  const col = Math.floor(x + GRID_HALF);
  const row = Math.floor(z + GRID_HALF);
  if (col < 0 || col >= SIZE || row < 0 || row >= SIZE) return null;
  return row * SIZE + col;
}

/**
 * Height of a cup's carved surface at horizontal distance `d` from its
 * centre (negative: below the board top). Outside the opening it is 0.
 */
export function cupSurfaceY(d: number): number {
  if (d >= CUP_RADIUS) return 0;
  return -CUP_DEPTH + (CUP_SPHERE_R - Math.sqrt(CUP_SPHERE_R ** 2 - d * d));
}

/**
 * Where to draw the beads resting in a cell, as world positions for `n`
 * beads (n <= MAX_DRAWN_BEADS). Field beads settle into the curved cup;
 * ring beads sit on the lacquered ring, a little higher where they rest on
 * the brass cup's rim. Order matches geometry.beadOffsets (top to bottom).
 */
export function beadRestPositions(cell: Cell, n: number): Vec3[] {
  const c = cellToWorld(cell);
  const ring = isRing(cell);
  const cup = hasBrassCup(cell);
  const count = Math.min(n, MAX_DRAWN_BEADS);
  return beadOffsets(count).map((o) => {
    const dx = (o.x / CELL) * 1.1;
    const dz = (o.y / CELL) * 1.1;
    const d = Math.hypot(dx, dz);
    const base = ring ? RING_THICKNESS + (cup && d < BRASS_CUP_RADIUS ? BRASS_RIM_HEIGHT * 0.6 : 0) : cupSurfaceY(d);
    return { x: c.x + dx, y: base + BEAD_RADIUS * 0.96, z: c.z + dz };
  });
}

/**
 * Splits a stack into how many dark and light beads to draw when it holds
 * more than MAX_DRAWN_BEADS (larger stacks also get count badges). Same
 * proportions as the SVG board so both views read alike.
 */
export function drawnCounts(dark: number, light: number): [number, number] {
  const total = dark + light;
  if (total <= MAX_DRAWN_BEADS) return [dark, light];
  if (dark === 0) return [0, MAX_DRAWN_BEADS];
  if (light === 0) return [MAX_DRAWN_BEADS, 0];
  const d = Math.min(MAX_DRAWN_BEADS - 1, Math.max(1, Math.round((MAX_DRAWN_BEADS * dark) / total)));
  return [d, MAX_DRAWN_BEADS - d];
}

/**
 * Position along a hop from `a` to `b` at progress t in [0, 1]: a straight
 * line in X/Z with a parabolic lift of `height` in Y, used for sowing beads.
 */
export function arcPoint(a: Vec3, b: Vec3, t: number, height: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t + 4 * height * t * (1 - t),
    z: a.z + (b.z - a.z) * t,
  };
}

/** One bead to draw: where it rests and whose it is. */
export interface BeadSlot {
  pos: Vec3;
  player: 0 | 1;
}

/**
 * Lays out the beads drawn for a cell holding `dark` and `light` beads.
 * Colours are dealt to the slots in angular order so each colour stays
 * together in the cluster, exactly like the SVG board.
 */
export function stackBeads(cell: Cell, dark: number, light: number): BeadSlot[] {
  const [d, l] = drawnCounts(dark, light);
  const n = d + l;
  const positions = beadRestPositions(cell, n);
  const centre = cellToWorld(cell);
  const order = positions
    .map((pos, i) => ({ pos, key: n > 1 ? Math.atan2(pos.z - centre.z, pos.x - centre.x) : i }))
    .sort((a, b) => a.key - b.key);
  return order.map((o, i) => ({ pos: o.pos, player: i < d ? 0 : 1 }));
}
