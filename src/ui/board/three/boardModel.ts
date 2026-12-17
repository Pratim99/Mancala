/**
 * Builds the static 3D board: the walnut slab with 64 carved openings, a
 * turned cup in every opening (enamel-lined for the 8 wells), gold bezels on
 * the wells, the lacquered entry ring inlaid on top with a brass cup in each
 * of its 32 side cells (compass stars in the corners), and a soft contact shadow underneath.
 *
 * Repeated parts are InstancedMeshes, so the whole static board is about ten
 * draw calls no matter how many cups it has.
 */
import {
  ExtrudeGeometry, Group, InstancedMesh, Matrix4, Mesh, Path, PlaneGeometry, Shape,
  SphereGeometry, TorusGeometry, type BufferGeometry, type Material,
} from 'three';
import { FIELD_CELLS, INNER_WELLS, OUTER_WELLS, RING_CELLS, isWell, type Cell } from '../../../core';
import {
  BOARD_CORNER, BOARD_HALF, BOARD_THICKNESS, BRASS_CUP_RADIUS, BRASS_RIM_HEIGHT, CUP_DEPTH, CUP_RADIUS,
  FIELD_HALF, GRID_HALF, RING_THICKNESS, cellToWorld, hasBrassCup,
} from './layout';
import type { BoardMaterials } from './materials';

/** Segments used for round openings; enough to look smooth at full-screen size. */
const ROUND_SEGMENTS = 40;

/**
 * Builds a rounded square centred on the origin as a Shape, in shape space
 * (x right, y = -world z). `half` is the half width and `r` the corner radius.
 */
export function roundedSquare(half: number, r: number): Shape {
  const s = new Shape();
  s.moveTo(-half + r, -half);
  s.lineTo(half - r, -half);
  s.quadraticCurveTo(half, -half, half, -half + r);
  s.lineTo(half, half - r);
  s.quadraticCurveTo(half, half, half - r, half);
  s.lineTo(-half + r, half);
  s.quadraticCurveTo(-half, half, -half, half - r);
  s.lineTo(-half, -half + r);
  s.quadraticCurveTo(-half, -half, -half + r, -half);
  return s;
}

/** Builds a circular hole path for a cell's cup opening (shape space). */
function cupHole(cell: Cell): Path {
  const p = cellToWorld(cell);
  const hole = new Path();
  hole.absarc(p.x, -p.z, CUP_RADIUS, 0, Math.PI * 2, true);
  return hole;
}

/**
 * Extrudes a flat shape into a slab of `depth`, lays it flat (shape y -> -z)
 * and moves it so its top face sits at `top`.
 */
function layFlat(shape: Shape, depth: number, bevel: number, top: number): ExtrudeGeometry {
  const geo = new ExtrudeGeometry(shape, {
    depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3,
    curveSegments: ROUND_SEGMENTS,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, top - depth - bevel, 0);
  return geo;
}

/** The walnut slab: a bevelled rounded square with an opening over every field cell. */
function buildSlab(mats: BoardMaterials): Mesh {
  const shape = roundedSquare(BOARD_HALF, BOARD_CORNER);
  for (const cell of FIELD_CELLS) shape.holes.push(cupHole(cell));
  const mesh = new Mesh(layFlat(shape, BOARD_THICKNESS, 0.04, 0), mats.walnut);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  mesh.name = 'walnut-slab';
  return mesh;
}

/** The lacquered entry ring: a thin band between the grid edge and the field edge. */
function buildEntryRing(mats: BoardMaterials): Mesh {
  const shape = roundedSquare(GRID_HALF, 0.06);
  const hole = new Path();
  hole.moveTo(-FIELD_HALF, -FIELD_HALF);
  hole.lineTo(-FIELD_HALF, FIELD_HALF);
  hole.lineTo(FIELD_HALF, FIELD_HALF);
  hole.lineTo(FIELD_HALF, -FIELD_HALF);
  hole.closePath();
  shape.holes.push(hole);
  const mesh = new Mesh(layFlat(shape, RING_THICKNESS * 0.7, RING_THICKNESS * 0.3, RING_THICKNESS), mats.ringLacquer);
  mesh.receiveShadow = true;
  mesh.name = 'entry-ring';
  return mesh;
}

/**
 * A shallow bowl of opening `radius` and `depth`: the bottom cap of a sphere
 * whose rim lies at y = 0 and whose lowest point is at y = -depth. Rendered
 * double-sided so its inside is visible.
 *
 * Its UVs are rewritten as polar coordinates (u = angle around the centre,
 * v = distance from the centre, 0 to 1 at the rim), so a texture painted in
 * horizontal bands (walnut.turnedCupMaps) wraps into concentric rings.
 */
export function bowlGeometry(radius: number, depth: number): SphereGeometry {
  const sphereR = (radius ** 2 + depth ** 2) / (2 * depth);
  const theta = Math.asin(radius / sphereR);
  const geo = new SphereGeometry(sphereR, ROUND_SEGMENTS, 10, 0, Math.PI * 2, Math.PI - theta, theta);
  geo.translate(0, sphereR - depth, 0);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    uv.setXY(i, Math.atan2(z, x) / (2 * Math.PI) + 0.5, Math.min(1, Math.hypot(x, z) / radius));
  }
  return geo;
}

/** Places one instance of `geometry` at the centre of each of `cells`. */
function instanceAt(geometry: BufferGeometry, material: Material, cells: readonly Cell[], name: string): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, cells.length);
  const m = new Matrix4();
  cells.forEach((cell, i) => {
    const p = cellToWorld(cell);
    mesh.setMatrixAt(i, m.makeTranslation(p.x, 0, p.z));
  });
  mesh.receiveShadow = true;
  mesh.name = name;
  return mesh;
}

/** The gold bezel around each well opening. */
function buildWellRims(mats: BoardMaterials): InstancedMesh {
  const geo = new TorusGeometry(CUP_RADIUS + 0.01, 0.02, 10, ROUND_SEGMENTS);
  geo.rotateX(Math.PI / 2);
  geo.translate(0, 0.004, 0);
  const rims = instanceAt(geo, mats.gold, [...OUTER_WELLS, ...INNER_WELLS], 'well-rims');
  rims.castShadow = true;
  return rims;
}

/**
 * The brass cups set into the 32 non-corner ring cells: a rolled rim
 * standing on the lacquer and a shallow, darker dish inside it. Two
 * instanced meshes.
 */
function buildBrassCups(mats: BoardMaterials): InstancedMesh[] {
  const tube = BRASS_RIM_HEIGHT * 0.55;
  const rimGeo = new TorusGeometry(BRASS_CUP_RADIUS - tube, tube, 10, ROUND_SEGMENTS);
  rimGeo.rotateX(Math.PI / 2);
  rimGeo.translate(0, RING_THICKNESS + BRASS_RIM_HEIGHT - tube, 0);
  const dishGeo = bowlGeometry(BRASS_CUP_RADIUS - tube, BRASS_RIM_HEIGHT * 0.9);
  dishGeo.translate(0, RING_THICKNESS + BRASS_RIM_HEIGHT, 0);
  const cells = RING_CELLS.filter(hasBrassCup);
  const rims = instanceAt(rimGeo, mats.brass, cells, 'brass-rims');
  rims.castShadow = true;
  return [rims, instanceAt(dishGeo, mats.brassDish, cells, 'brass-dishes')];
}

/** A soft shadow quad under the board so it does not float on the page. */
function buildContactShadow(mats: BoardMaterials): Mesh {
  const size = BOARD_HALF * 2.5;
  const geo = new PlaneGeometry(size, size);
  geo.rotateX(-Math.PI / 2);
  const mesh = new Mesh(geo, mats.contactShadow);
  mesh.position.y = -BOARD_THICKNESS - 0.1;
  mesh.renderOrder = -1;
  mesh.name = 'contact-shadow';
  return mesh;
}

/** Assembles the complete static board. */
export function buildBoardModel(mats: BoardMaterials): Group {
  const group = new Group();
  group.name = 'board';
  const cup = bowlGeometry(CUP_RADIUS, CUP_DEPTH);
  const plainCups = FIELD_CELLS.filter((c) => !isWell(c));
  group.add(
    buildContactShadow(mats),
    buildSlab(mats),
    buildEntryRing(mats),
    ...buildBrassCups(mats),
    instanceAt(cup, mats.cupWood, plainCups, 'cups'),
    instanceAt(cup, mats.enamelCrimson, OUTER_WELLS, 'outer-wells'),
    instanceAt(cup, mats.enamelEmerald, INNER_WELLS, 'inner-wells'),
    buildWellRims(mats),
  );
  return group;
}

/** Frees the GPU buffers of every mesh in a group built by buildBoardModel. */
export function disposeBoardModel(group: Group): void {
  group.traverse((obj) => {
    if (obj instanceof Mesh) obj.geometry.dispose();
  });
}
