/**
 * The interaction overlay of the 3D board: gold rings on clickable cells,
 * the hovered and selected cell, the eight direction arrows, the sow preview
 * (ghost beads, landing rings, a dotted path and step numbers) and faint
 * marks for the previous turn. Mirrors what the SVG board draws for the same
 * OverlaySpec.
 *
 * Rings and dots are InstancedMeshes; the arrows are eight small meshes built
 * once and only moved, shown or restyled.
 */
import {
  CylinderGeometry, DoubleSide, ExtrudeGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, RingGeometry, Shape, SphereGeometry, Vector3, type Object3D,
} from 'three';
import { DIRECTIONS, isRing, type Cell } from '../../../core';
import type { OverlaySpec } from '../types';
import { LabelFactory } from './labels';
import { BEAD_RADIUS, CUP_RADIUS, RING_SPOT_RADIUS, cellToWorld, type Vec3 } from './layout';
import { BEAD_COLORS, type BoardMaterials } from './materials';

/** Most ring highlights shown at once (every grid cell). */
const MAX_RINGS = 100;

/** Most dots in a dotted path. */
const MAX_DOTS = 160;

/** Gap between dots on a dotted path, in world units. */
const DOT_SPACING = 0.15;

/** Distance from the selected cell's centre to each arrow. */
const ARROW_DIST = 0.66;

/** Height at which arrows float above the board. */
const ARROW_Y = 0.16;

/** Radius of a highlight ring around a cell (ring dimple or cup). */
function ringRadius(cell: Cell): number {
  return (isRing(cell) ? RING_SPOT_RADIUS : CUP_RADIUS) + 0.04;
}

/** Draws the overlay and answers which arrow (if any) a ray hits. */
export class OverlayLayer {
  /** Root object to add to the scene. */
  readonly root = new Group();
  private readonly targets: InstancedMesh;
  private readonly ghostRings: InstancedMesh;
  private readonly ghostBeads: InstancedMesh;
  private readonly ghostDots: InstancedMesh;
  private readonly lastDots: InstancedMesh;
  private readonly hover: Mesh;
  private readonly selected: Mesh;
  private readonly lastPlace: Mesh;
  private readonly lastOrigin: Mesh;
  private readonly labelRoot = new Group();
  private readonly labels = new LabelFactory();
  /** The eight arrow discs, indexed by direction. */
  readonly arrows: Mesh[] = [];
  private readonly arrowMats: { on: MeshStandardMaterial; hot: MeshStandardMaterial; off: MeshStandardMaterial };
  private readonly m = new Matrix4();
  private hoverCell: Cell | null = null;
  private targetSet = new Set<Cell>();

  /** Builds every overlay mesh (all hidden until the first render). */
  constructor(mats: BoardMaterials) {
    const ringGeo = new RingGeometry(0.9, 1, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const thickRing = new RingGeometry(0.82, 1, 48);
    thickRing.rotateX(-Math.PI / 2);
    /** Makes an additive gold material for glowing marks. */
    const glow = (opacity: number): MeshBasicMaterial => new MeshBasicMaterial({
      color: '#ffd76e', transparent: true, opacity, depthWrite: false, side: DoubleSide, toneMapped: false,
    });

    this.targets = this.instanced(ringGeo, glow(0.75), MAX_RINGS);
    this.ghostRings = this.instanced(ringGeo, glow(0.85), MAX_RINGS);
    this.ghostBeads = this.instanced(new SphereGeometry(BEAD_RADIUS, 20, 14), mats.ghostBead, 28);
    const dotGeo = new SphereGeometry(0.026, 8, 6);
    this.ghostDots = this.instanced(dotGeo, glow(0.95), MAX_DOTS);
    this.lastDots = this.instanced(dotGeo, glow(0.35), MAX_DOTS);
    this.hover = new Mesh(thickRing, glow(1));
    this.selected = new Mesh(thickRing, glow(1));
    this.lastPlace = new Mesh(ringGeo, glow(0.45));
    this.lastOrigin = new Mesh(ringGeo, glow(0.5));
    for (const mesh of [this.hover, this.selected, this.lastPlace, this.lastOrigin]) mesh.visible = false;

    this.arrowMats = {
      on: mats.gold,
      hot: new MeshStandardMaterial({ color: '#ffe7a3', metalness: 0.9, roughness: 0.2, emissive: '#5a4210' }),
      off: new MeshStandardMaterial({ color: '#6b5a40', metalness: 0.6, roughness: 0.5, transparent: true, opacity: 0.35 }),
    };
    this.buildArrows();
    this.root.add(
      this.lastDots, this.lastPlace, this.lastOrigin, this.targets, this.hover, this.selected,
      this.ghostRings, this.ghostDots, this.ghostBeads, ...this.arrows, this.labelRoot,
    );
  }

  /** Creates an empty, never-culled InstancedMesh. */
  private instanced(geo: RingGeometry | SphereGeometry, mat: MeshBasicMaterial | MeshStandardMaterial, max: number): InstancedMesh {
    const mesh = new InstancedMesh(geo, mat, max);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    return mesh;
  }

  /** Builds the eight gold arrow discs, each with a dark chevron pointing its way. */
  private buildArrows(): void {
    const disc = new CylinderGeometry(0.17, 0.17, 0.045, 36);
    const chevronShape = new Shape();
    // An arrowhead pointing along +X in shape space, rotated per direction below.
    chevronShape.moveTo(-0.09, -0.018);
    chevronShape.lineTo(0.035, -0.018);
    chevronShape.lineTo(0.0, -0.07);
    chevronShape.lineTo(0.03, -0.07);
    chevronShape.lineTo(0.095, 0);
    chevronShape.lineTo(0.03, 0.07);
    chevronShape.lineTo(0.0, 0.07);
    chevronShape.lineTo(0.035, 0.018);
    chevronShape.lineTo(-0.09, 0.018);
    chevronShape.closePath();
    const chevronGeo = new ExtrudeGeometry(chevronShape, { depth: 0.012, bevelEnabled: false });
    chevronGeo.rotateX(-Math.PI / 2);
    const chevronMat = new MeshBasicMaterial({ color: '#2a1704' });
    DIRECTIONS.forEach(([dr, dc], dir) => {
      const arrow = new Mesh(disc, this.arrowMats.on);
      arrow.castShadow = true;
      const chevron = new Mesh(chevronGeo, chevronMat);
      chevron.position.y = 0.023;
      // Shape +X maps to world +X; rotate about Y so it points to (dc, dr) on the board.
      chevron.rotation.y = -Math.atan2(dr, dc);
      chevron.raycast = () => {};
      arrow.add(chevron);
      arrow.userData.dir = dir;
      arrow.visible = false;
      this.arrows.push(arrow);
    });
  }

  /** Redraws the whole overlay from `spec`. */
  render(spec: OverlaySpec): void {
    this.targetSet = new Set(spec.targets);
    this.labelRoot.clear();
    this.placeRings(this.targets, spec.targets, 0.045);
    this.drawLastMove(spec);
    this.drawSelection(spec);
    this.drawGhost(spec);
    this.setHover(this.hoverCell);
  }

  /** True if `cell` is one the player may click right now. */
  isTarget(cell: Cell): boolean {
    return this.targetSet.has(cell);
  }

  /** Highlights `cell` under the pointer if it is a target; returns true if anything changed. */
  setHover(cell: Cell | null): boolean {
    const shown = cell !== null && this.targetSet.has(cell) ? cell : null;
    const changed = shown !== this.hoverCell || this.hover.visible !== (shown !== null);
    this.hoverCell = shown;
    this.hover.visible = shown !== null;
    if (shown !== null) this.placeMesh(this.hover, shown, 0.05, 1.04);
    return changed;
  }

  /** Lays one ring instance per cell in `cells` at height `y`, sized to each cell. */
  private placeRings(mesh: InstancedMesh, cells: readonly Cell[], y: number): void {
    cells.forEach((cell, i) => {
      const p = cellToWorld(cell);
      const r = ringRadius(cell);
      this.m.makeScale(r, 1, r).setPosition(p.x, p.y + y, p.z);
      mesh.setMatrixAt(i, this.m);
    });
    mesh.count = cells.length;
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** Positions and scales a single ring mesh around `cell`. */
  private placeMesh(mesh: Mesh, cell: Cell, y: number, scale = 1): void {
    const p = cellToWorld(cell);
    const r = ringRadius(cell) * scale;
    mesh.position.set(p.x, p.y + y, p.z);
    mesh.scale.set(r, 1, r);
  }

  /** Shows the selected-cell ring and the eight arrows around it (or hides them). */
  private drawSelection(spec: OverlaySpec): void {
    const sel = spec.selected;
    this.selected.visible = sel !== null;
    if (sel !== null) this.placeMesh(this.selected, sel, 0.055, 1.12);
    const centre = sel !== null ? cellToWorld(sel) : null;
    this.arrows.forEach((arrow, dir) => {
      const a = spec.arrows.find((x) => x.dir === dir);
      arrow.visible = centre !== null && a !== undefined;
      if (!arrow.visible || !centre || !a) return;
      const [dr, dc] = DIRECTIONS[dir];
      arrow.position.set(centre.x + dc * ARROW_DIST, ARROW_Y, centre.z + dr * ARROW_DIST);
      const hot = spec.ghost?.dir === dir;
      arrow.material = !a.enabled ? this.arrowMats.off : hot ? this.arrowMats.hot : this.arrowMats.on;
      arrow.scale.setScalar(hot ? 1.18 : 1);
      arrow.userData.enabled = a.enabled;
      arrow.children[0].visible = a.enabled;
      arrow.castShadow = a.enabled;
    });
  }

  /** Draws the sow preview: ghost beads above each landing cell, rings, a dotted path and step numbers. */
  private drawGhost(spec: OverlaySpec): void {
    const g = spec.ghost;
    const path = g ? g.path : [];
    this.placeRings(this.ghostRings, path, 0.06);
    path.forEach((cell, i) => {
      const p = cellToWorld(cell);
      this.m.makeTranslation(p.x + 0.19, 0.32, p.z - 0.19);
      this.ghostBeads.setMatrixAt(i, this.m);
      this.ghostBeads.setColorAt(i, BEAD_COLORS[g!.player]);
      this.addLabel(this.labels.make(String(i + 1), 'gold', 0.17), { x: p.x - 0.12, y: 0.42, z: p.z - 0.3 });
    });
    this.ghostBeads.count = path.length;
    this.ghostBeads.instanceMatrix.needsUpdate = true;
    if (this.ghostBeads.instanceColor) this.ghostBeads.instanceColor.needsUpdate = true;
    const from = spec.selected;
    const line = g && from !== null ? [from, ...g.path] : [];
    this.placeDots(this.ghostDots, line.map(cellToWorld), 0.1);
  }

  /** Draws the previous turn faintly: a ring on the placed bead and a dotted line along the sow. */
  private drawLastMove(spec: OverlaySpec): void {
    this.lastPlace.visible = spec.lastPlace !== null;
    if (spec.lastPlace !== null) this.placeMesh(this.lastPlace, spec.lastPlace, 0.04, 1.1);
    const sow = spec.lastSow && spec.lastSow.path.length > 0 ? spec.lastSow : null;
    this.lastOrigin.visible = sow !== null;
    if (sow) this.placeMesh(this.lastOrigin, sow.from, 0.04, 0.35);
    this.placeDots(this.lastDots, sow ? [sow.from, ...sow.path].map(cellToWorld) : [], 0.035);
  }

  /** Fills `mesh` with evenly spaced dots along the polyline through `points`, `lift` above it. */
  private placeDots(mesh: InstancedMesh, points: Vec3[], lift: number): void {
    let n = 0;
    const a = new Vector3();
    const b = new Vector3();
    for (let i = 1; i < points.length && n < MAX_DOTS; i++) {
      a.set(points[i - 1].x, Math.max(points[i - 1].y, 0) + lift, points[i - 1].z);
      b.set(points[i].x, Math.max(points[i].y, 0) + lift, points[i].z);
      const steps = Math.max(1, Math.round(a.distanceTo(b) / DOT_SPACING));
      for (let s = i === 1 ? 0 : 1; s <= steps && n < MAX_DOTS; s++) {
        const t = s / steps;
        this.m.makeTranslation(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
        mesh.setMatrixAt(n++, this.m);
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** Positions a label sprite and adds it to the overlay. */
  private addLabel(sprite: Object3D, at: Vec3): void {
    sprite.position.set(at.x, at.y, at.z);
    this.labelRoot.add(sprite);
  }

  /** The arrows that can currently be clicked (for ray picking). */
  clickableArrows(): Mesh[] {
    return this.arrows.filter((a) => a.visible && a.userData.enabled);
  }

  /** True while a hovered target cell is highlighted. */
  get hoverActive(): boolean {
    return this.hover.visible;
  }

  /** Frees geometries, materials and label textures owned by the overlay. */
  dispose(): void {
    this.root.traverse((obj) => {
      if (obj instanceof Mesh) {
        obj.geometry.dispose();
        if (obj.material instanceof MeshBasicMaterial) obj.material.dispose();
      }
    });
    this.arrowMats.hot.dispose();
    this.arrowMats.off.dispose();
    this.labels.dispose();
  }
}
