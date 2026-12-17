/**
 * The dynamic, game-state-driven part of the 3D board: the beads, count
 * badges on big stacks, and ownership marks (tinted squares, halos on wells,
 * "=" marks on tied wells).
 *
 * All beads on the board are ONE InstancedMesh with per-instance colours, so
 * drawing 56 beads costs a single draw call; the beads being carried during
 * a sow ("the hand") are a second one. Redrawing only rewrites instance
 * matrices, which is a few microseconds.
 */
import {
  Group, InstancedMesh, Matrix4, MeshBasicMaterial, MeshStandardMaterial, Path, ShapeGeometry,
  SphereGeometry, TorusGeometry, type Object3D,
} from 'three';
import {
  CELL_COUNT, isWell, ownerOf, type Cell, type GameState, type Player,
} from '../../../core';
import { MAX_DRAWN_BEADS } from '../geometry';
import { roundedSquare } from './boardModel';
import { LabelFactory } from './labels';
import { BEAD_RADIUS, CUP_RADIUS, cellToWorld, stackBeads, type Vec3 } from './layout';
import { BEAD_COLORS, type BoardMaterials } from './materials';

/** Most beads that can be on the board at once (28 each). */
const MAX_BEADS = 64;

/** Most beads one player can lift in a single sow. */
const MAX_HAND = 28;

/** Where a freshly dropped bead was drawn, so it can be animated into place. */
export interface DroppedBead {
  index: number;
  rest: Vec3;
}

/** Draws beads, badges and ownership marks for a GameState. */
export class PieceLayer {
  /** Root object to add to the scene. */
  readonly root = new Group();
  private readonly beads: InstancedMesh;
  private readonly hand: InstancedMesh;
  private readonly tints: [InstancedMesh, InstancedMesh];
  private readonly halos: [InstancedMesh, InstancedMesh];
  private readonly labelRoot = new Group();
  private readonly labels = new LabelFactory();
  private readonly restY = new Float32Array(MAX_BEADS);
  private readonly m = new Matrix4();

  /** Creates the instanced meshes (empty until the first render). */
  constructor(mats: BoardMaterials) {
    const sphere = new SphereGeometry(BEAD_RADIUS, 28, 18);
    this.beads = new InstancedMesh(sphere, mats.bead, MAX_BEADS);
    this.beads.castShadow = true;
    this.beads.receiveShadow = true;
    this.hand = new InstancedMesh(sphere, mats.bead, MAX_HAND);
    this.hand.castShadow = true;
    // Bounding spheres would be computed from the first layout and then go
    // stale as beads move; the board is always in view, so skip culling.
    this.beads.frustumCulled = false;
    this.hand.frustumCulled = false;
    this.beads.count = 0;
    this.hand.count = 0;

    const tintGeo = tintGeometry();
    // Dark's tint is slate, not black: a black tint would vanish on the black board.
    this.tints = [
      this.instanced(tintGeo, new MeshBasicMaterial({ color: '#4a5370', transparent: true, opacity: 0.32, depthWrite: false })),
      this.instanced(tintGeo, new MeshBasicMaterial({ color: '#fff0d2', transparent: true, opacity: 0.17, depthWrite: false })),
    ];
    const haloGeo = new TorusGeometry(CUP_RADIUS + 0.075, 0.024, 8, 48);
    haloGeo.rotateX(Math.PI / 2);
    this.halos = [
      this.instanced(haloGeo, new MeshStandardMaterial({ color: '#0a0a0e', roughness: 0.4 })),
      this.instanced(haloGeo, new MeshStandardMaterial({ color: '#fbf1dc', emissive: '#6b5a3a', roughness: 0.4 })),
    ];
    this.root.add(...this.tints, ...this.halos, this.beads, this.hand, this.labelRoot);
  }

  /** Creates an empty, never-culled InstancedMesh with room for every field cell. */
  private instanced(geo: TorusGeometry | ShapeGeometry, mat: MeshBasicMaterial | MeshStandardMaterial): InstancedMesh {
    const mesh = new InstancedMesh(geo, mat, CELL_COUNT);
    mesh.count = 0;
    mesh.frustumCulled = false;
    return mesh;
  }

  /**
   * Redraws everything for `state`. If `drop` names a cell and player, the
   * newest bead of that player there is reported back so the caller can
   * animate it falling into place.
   */
  render(state: GameState, drop?: { cell: Cell; player: Player }): DroppedBead | null {
    let n = 0;
    let dropped: DroppedBead | null = null;
    const tintCount = [0, 0];
    const haloCount = [0, 0];
    this.clearLabels();
    for (let cell = 0; cell < CELL_COUNT; cell++) {
      const [d, l] = state.beads[cell];
      const owner = ownerOf(state, cell);
      if (owner !== null) this.markOwner(state, cell, owner, tintCount, haloCount);
      if (d + l === 0) continue;
      const slots = stackBeads(cell, d, l);
      slots.forEach((s, i) => {
        this.m.makeTranslation(s.pos.x, s.pos.y, s.pos.z);
        this.beads.setMatrixAt(n, this.m);
        this.beads.setColorAt(n, BEAD_COLORS[s.player]);
        this.restY[n] = s.pos.y;
        const isNewest = drop && drop.cell === cell && s.player === drop.player
          && slots.slice(i + 1).every((t) => t.player !== drop.player);
        if (isNewest) dropped = { index: n, rest: s.pos };
        n++;
      });
      if (d + l > MAX_DRAWN_BEADS) this.addBadges(cell, d, l);
    }
    this.beads.count = n;
    this.beads.instanceMatrix.needsUpdate = true;
    if (this.beads.instanceColor) this.beads.instanceColor.needsUpdate = true;
    for (const p of [0, 1] as const) {
      this.tints[p].count = tintCount[p];
      this.tints[p].instanceMatrix.needsUpdate = true;
      this.halos[p].count = haloCount[p];
      this.halos[p].instanceMatrix.needsUpdate = true;
    }
    return dropped;
  }

  /** Adds the ownership mark for one owned field cell (tint, plus a halo if it is a well). */
  private markOwner(state: GameState, cell: Cell, owner: Player, tintCount: number[], haloCount: number[]): void {
    const p = cellToWorld(cell);
    this.m.makeTranslation(p.x, 0.003, p.z);
    this.tints[owner].setMatrixAt(tintCount[owner]++, this.m);
    if (!isWell(cell)) return;
    this.m.makeTranslation(p.x, 0.01, p.z);
    this.halos[owner].setMatrixAt(haloCount[owner]++, this.m);
    const [d, l] = state.beads[cell];
    if (d === l) {
      // Tied well: a small "=" pennant in the last sower's colour.
      this.addLabel(this.labels.make('=', owner === 0 ? 'dark' : 'light', 0.2), { x: p.x + 0.34, y: 0.2, z: p.z - 0.34 });
    }
  }

  /** Adds Dark and Light count badges in front of a stack too big to draw bead by bead. */
  private addBadges(cell: Cell, dark: number, light: number): void {
    const p = cellToWorld(cell);
    if (dark > 0) this.addLabel(this.labels.make(String(dark), 'dark', 0.3), { x: p.x - 0.24, y: 0.36, z: p.z + 0.38 });
    if (light > 0) this.addLabel(this.labels.make(String(light), 'light', 0.3), { x: p.x + 0.24, y: 0.36, z: p.z + 0.38 });
  }

  /** Positions a label sprite and adds it to the label group. */
  private addLabel(sprite: Object3D, at: Vec3): void {
    sprite.position.set(at.x, at.y, at.z);
    this.labelRoot.add(sprite);
  }

  /** Removes every label sprite (their cached materials are kept for reuse). */
  private clearLabels(): void {
    this.labelRoot.clear();
  }

  /** Moves one board bead vertically by `lift` above its resting height (for drop animations). */
  liftBead(index: number, lift: number): void {
    this.beads.getMatrixAt(index, this.m);
    this.m.elements[13] = this.restY[index] + lift;
    this.beads.setMatrixAt(index, this.m);
    this.beads.instanceMatrix.needsUpdate = true;
  }

  /**
   * Shows `count` of `player`'s beads held in a loose cluster centred on
   * `at` (the sowing hand). A count of 0 hides the hand.
   */
  setHand(count: number, player: Player, at: Vec3): void {
    const k = Math.min(count, MAX_HAND);
    for (let i = 0; i < k; i++) {
      // Golden-angle spiral keeps the cluster compact for any count.
      const a = i * 2.39996;
      const r = BEAD_RADIUS * 1.25 * Math.sqrt(i);
      this.m.makeTranslation(at.x + Math.cos(a) * r, at.y + (i % 3) * BEAD_RADIUS * 0.5, at.z + Math.sin(a) * r);
      this.hand.setMatrixAt(i, this.m);
      this.hand.setColorAt(i, BEAD_COLORS[player]);
    }
    this.hand.count = k;
    this.hand.instanceMatrix.needsUpdate = true;
    if (this.hand.instanceColor) this.hand.instanceColor.needsUpdate = true;
  }

  /** Frees geometries, the ownership materials and cached label textures. */
  dispose(): void {
    this.beads.geometry.dispose();
    for (const mesh of [...this.tints, ...this.halos]) {
      mesh.geometry.dispose();
      (mesh.material as MeshBasicMaterial).dispose();
      mesh.dispose();
    }
    this.beads.dispose();
    this.hand.dispose();
    this.labels.dispose();
  }
}

/** A flat rounded square covering one cell, with a hole where the cup opening is. */
function tintGeometry(): ShapeGeometry {
  const s = roundedSquare(0.46, 0.13);
  const hole = new Path();
  hole.absarc(0, 0, CUP_RADIUS + 0.02, 0, Math.PI * 2, true);
  s.holes.push(hole);
  const geo = new ShapeGeometry(s, 32);
  geo.rotateX(-Math.PI / 2);
  return geo;
}
