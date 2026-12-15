/**
 * SVG rendering of the Five Wells board. Draws the static walnut board,
 * royal-blue felt ring with gold embroidery, carved cups and felt-lined wells
 * once, then redraws the dynamic layers (ownership tints, beads, highlights,
 * direction arrows, ghost previews) on demand. It owns no game logic: it
 * reports clicks/hover through BoardHandlers and draws what it is told.
 */
import {
  DIRECTIONS, INNER_WELLS, OUTER_WELLS, PLAYER_NAMES, RING_CELLS, SIZE,
  cellAt, cellName, cloneState, isRing, isWell, ownerOf, sowPath,
  type Cell, type GameState, type Player, type SowMove,
} from '../core';
import { clearChildren, sleep, svgEl } from './dom';
import {
  BEAD_R, CELL, CUP_R, MAX_DRAWN_BEADS, ORIGIN, RING_SPOT_R, VIEW,
  beadOffsets, cellCenter, cellCorner, type Point,
} from './geometry';
import { DEF, buildDefs, ref } from './svgDefs';

/** Callbacks the view raises on user input; the controller decides what they mean. */
export interface BoardHandlers {
  /** A grid cell was clicked or tapped. */
  onCellClick(cell: Cell): void;
  /** A direction arrow (index into DIRECTIONS) was clicked or tapped. */
  onArrowClick(dir: number, pointerType: string): void;
  /** The pointer entered (dir) or left (null) a direction arrow. */
  onArrowHover(dir: number | null): void;
  /** Somewhere that is neither a cell nor an arrow was clicked. */
  onBackgroundClick(): void;
}

/** One of the eight arrows drawn around a selected cell. */
export interface ArrowSpec {
  dir: number;
  enabled: boolean;
}

/** Everything drawn on top of the position: highlights, selection, arrows, previews. */
export interface OverlaySpec {
  /** Cells the mover may click right now (pulsing gold rings). */
  targets: readonly Cell[];
  /** The cell chosen to sow from, if any. */
  selected: Cell | null;
  /** Arrows around the selected cell. */
  arrows: readonly ArrowSpec[];
  /** Ghost beads for a previewed sow. */
  ghost: { path: readonly Cell[]; player: Player; dir: number } | null;
  /** The previous turn's placement and sow, drawn faintly for orientation. */
  lastPlace: Cell | null;
  lastSow: { from: Cell; path: readonly Cell[] } | null;
}

/** An overlay with nothing on it. */
export const EMPTY_OVERLAY: OverlaySpec = {
  targets: [], selected: null, arrows: [], ghost: null, lastPlace: null, lastSow: null,
};

/** Milliseconds between bead drops in the sow animation. */
const DROP_MS = 120;

/** Field files a..h for the engraved coordinates. */
const FILES = 'abcdefgh';

/** Inner edge of the felt ring band and outer edge of the field, in user units. */
const FIELD_MIN = ORIGIN + CELL;
const FIELD_MAX = ORIGIN + CELL * (SIZE - 1);
const GRID_MAX = ORIGIN + CELL * SIZE;

/** Renders the board into an SVG and keeps references to its dynamic layers. */
export class BoardView {
  /** The root SVG element (already inserted into the container). */
  readonly svg: SVGSVGElement;
  private readonly ownershipLayer: SVGGElement;
  private readonly lastMoveLayer: SVGGElement;
  private readonly beadLayer: SVGGElement;
  private readonly highlightLayer: SVGGElement;
  private readonly ghostLayer: SVGGElement;
  private readonly arrowLayer: SVGGElement;
  private readonly hitTitles = new Map<Cell, SVGTitleElement>();

  /**
   * Builds the board inside `container` and wires pointer events to `handlers`.
   * The expensive filtered artwork (wood, felt, cups) lives in its own SVG on
   * its own compositing layer, so redrawing beads and highlights never forces
   * the grain and felt filters to run again.
   */
  constructor(container: HTMLElement, private readonly handlers: BoardHandlers) {
    const staticSvg = svgEl('svg', { viewBox: `0 0 ${VIEW} ${VIEW}`, class: 'board-svg board-static', 'aria-hidden': 'true' });
    staticSvg.appendChild(buildDefs());
    this.drawFrame(staticSvg);
    this.drawFeltRing(staticSvg);
    this.drawField(staticSvg);
    this.drawCoordinates(staticSvg);

    this.svg = svgEl('svg', {
      viewBox: `0 0 ${VIEW} ${VIEW}`,
      class: 'board-svg board-dynamic',
      role: 'img',
      'aria-label': 'Five Wells board',
    });
    this.ownershipLayer = svgEl('g', { class: 'layer-ownership' }, this.svg);
    this.lastMoveLayer = svgEl('g', { class: 'layer-last', 'pointer-events': 'none' }, this.svg);
    this.highlightLayer = svgEl('g', { class: 'layer-highlight', 'pointer-events': 'none' }, this.svg);
    this.beadLayer = svgEl('g', { class: 'layer-beads', 'pointer-events': 'none' }, this.svg);
    this.ghostLayer = svgEl('g', { class: 'layer-ghost', 'pointer-events': 'none' }, this.svg);
    this.drawHitAreas();
    this.arrowLayer = svgEl('g', { class: 'layer-arrows' }, this.svg);
    this.svg.addEventListener('click', (e) => this.onSvgClick(e));
    container.append(staticSvg, this.svg);
  }

  // ---------------------------------------------------------------- static board

  /** Draws the walnut slab: grain-filtered rounded rectangle, bevel and varnish sheen. */
  private drawFrame(root: SVGSVGElement): void {
    const g = svgEl('g', { class: 'frame' }, root);
    svgEl('rect', { x: 2, y: 2, width: VIEW - 4, height: VIEW - 4, rx: 30, fill: '#3a2213', filter: ref(DEF.wood) }, g);
    svgEl('rect', {
      x: 3.5, y: 3.5, width: VIEW - 7, height: VIEW - 7, rx: 29,
      fill: 'none', stroke: ref(DEF.frameBevel), 'stroke-width': 3,
    }, g);
    // A routed groove separating the outer frame from the playing surface.
    const groove = ORIGIN - 14;
    svgEl('rect', {
      x: groove, y: groove, width: VIEW - 2 * groove, height: VIEW - 2 * groove, rx: 18,
      fill: 'none', stroke: '#140904', 'stroke-opacity': 0.55, 'stroke-width': 2.5,
    }, g);
    svgEl('rect', {
      x: groove + 1.5, y: groove + 2, width: VIEW - 2 * groove - 3, height: VIEW - 2 * groove - 3, rx: 17,
      fill: 'none', stroke: '#f1c48d', 'stroke-opacity': 0.14, 'stroke-width': 1.2,
    }, g);
  }

  /**
   * Draws the royal-blue felt band covering the 36 ring cells, its golden
   * embroidered stitching, corner motifs and a stitched dimple per ring cell.
   */
  private drawFeltRing(root: SVGSVGElement): void {
    const g = svgEl('g', { class: 'felt-ring' }, root);
    const o = ORIGIN;
    const outer = `M${o + 14},${o} H${GRID_MAX - 14} Q${GRID_MAX},${o} ${GRID_MAX},${o + 14} V${GRID_MAX - 14}`
      + ` Q${GRID_MAX},${GRID_MAX} ${GRID_MAX - 14},${GRID_MAX} H${o + 14} Q${o},${GRID_MAX} ${o},${GRID_MAX - 14}`
      + ` V${o + 14} Q${o},${o} ${o + 14},${o} Z`;
    const inner = `M${FIELD_MIN},${FIELD_MIN} V${FIELD_MAX} H${FIELD_MAX} V${FIELD_MIN} Z`;
    const band = svgEl('g', { filter: ref(DEF.insetSoft) }, g);
    svgEl('path', { d: outer + inner, 'fill-rule': 'evenodd', fill: '#1d3b95', filter: ref(DEF.felt) }, band);

    /** Draws one embroidered stitch line: a dark "hole" line under a dashed gold thread, `inset` from an edge. */
    const stitchRect = (inset: number, outerEdge: boolean): void => {
      const lo = outerEdge ? o + inset : FIELD_MIN - inset;
      const hi = outerEdge ? GRID_MAX - inset : FIELD_MAX + inset;
      const attrs = { x: lo, y: lo, width: hi - lo, height: hi - lo, rx: outerEdge ? 10 : 3, fill: 'none' };
      svgEl('rect', { ...attrs, stroke: '#020617', 'stroke-opacity': 0.55, 'stroke-width': 3.2, 'stroke-dasharray': '7 4', transform: 'translate(0.8 1.2)' }, g);
      svgEl('rect', { ...attrs, stroke: ref(DEF.goldThread), 'stroke-width': 2.2, 'stroke-dasharray': '7 4', 'stroke-linecap': 'round' }, g);
    };
    stitchRect(8, true);
    stitchRect(13, true);
    stitchRect(8, false);

    for (const cell of RING_CELLS) {
      const c = cellCenter(cell);
      svgEl('circle', { cx: c.x, cy: c.y, r: RING_SPOT_R, fill: ref(DEF.dimple) }, g);
      svgEl('circle', {
        cx: c.x, cy: c.y, r: RING_SPOT_R - 3, fill: 'none', stroke: '#e8c066',
        'stroke-opacity': 0.42, 'stroke-width': 1.1, 'stroke-dasharray': '2.5 3',
      }, g);
    }
    for (const [r, col] of [[0, 0], [0, SIZE - 1], [SIZE - 1, 0], [SIZE - 1, SIZE - 1]]) {
      this.drawCornerMotif(g, cellCenter(cellAt(r, col)));
    }
  }

  /** Draws a small embroidered four-petal rosette centred on `p`. */
  private drawCornerMotif(parent: SVGGElement, p: Point): void {
    const g = svgEl('g', { transform: `translate(${p.x} ${p.y})`, opacity: 0.85 }, parent);
    for (let i = 0; i < 4; i++) {
      svgEl('path', {
        d: 'M0,-4 C6,-10 6,-20 0,-25 C-6,-20 -6,-10 0,-4 Z',
        transform: `rotate(${45 + i * 90})`,
        fill: 'none', stroke: ref(DEF.goldThread), 'stroke-width': 1.6, 'stroke-dasharray': '3 2',
      }, g);
      svgEl('circle', { cx: 0, cy: -21, r: 1.6, fill: '#f6d47e', transform: `rotate(${i * 90})` }, g);
    }
    svgEl('circle', { r: 3.2, fill: '#f0c95e', stroke: '#7a5410', 'stroke-width': 0.8 }, g);
  }

  /** Draws the inner walnut field: a recessed panel with 56 carved cups and 8 felt-lined wells. */
  private drawField(root: SVGSVGElement): void {
    const g = svgEl('g', { class: 'field' }, root);
    // Thin shadow where the field meets the felt, so the felt reads as laid on top.
    svgEl('rect', {
      x: FIELD_MIN + 1, y: FIELD_MIN + 1, width: FIELD_MAX - FIELD_MIN - 2, height: FIELD_MAX - FIELD_MIN - 2,
      fill: 'none', stroke: '#0b0502', 'stroke-opacity': 0.45, 'stroke-width': 5,
    }, g);

    const cups = svgEl('g', { filter: ref(DEF.inset) }, g);
    for (let r = 1; r < SIZE - 1; r++) {
      for (let c = 1; c < SIZE - 1; c++) {
        const cell = cellAt(r, c);
        if (isWell(cell)) continue;
        const p = cellCenter(cell);
        svgEl('circle', { cx: p.x, cy: p.y, r: CUP_R, fill: ref(DEF.cupShade) }, cups);
      }
    }
    const rims = svgEl('g', { 'pointer-events': 'none' }, g);
    for (let r = 1; r < SIZE - 1; r++) {
      for (let c = 1; c < SIZE - 1; c++) {
        const cell = cellAt(r, c);
        if (isWell(cell)) continue;
        const p = cellCenter(cell);
        svgEl('circle', { cx: p.x, cy: p.y, r: CUP_R + 0.8, fill: 'none', stroke: ref(DEF.cupRim), 'stroke-width': 2 }, rims);
      }
    }
    for (const w of OUTER_WELLS) this.drawWell(g, w, '#8c1631');
    for (const w of INNER_WELLS) this.drawWell(g, w, '#0d6a4c');
  }

  /** Draws one felt-lined well cup in `color`, ringed by a gold rim and stitched thread. */
  private drawWell(parent: SVGGElement, cell: Cell, color: string): void {
    const p = cellCenter(cell);
    const g = svgEl('g', { class: 'well' }, parent);
    svgEl('circle', { cx: p.x, cy: p.y, r: CUP_R + 4, fill: '#120803', 'fill-opacity': 0.35 }, g);
    const cup = svgEl('g', { filter: ref(DEF.inset) }, g);
    svgEl('circle', { cx: p.x, cy: p.y, r: CUP_R + 1, fill: color, filter: ref(DEF.felt) }, cup);
    svgEl('circle', {
      cx: p.x, cy: p.y, r: CUP_R - 5, fill: 'none', stroke: '#020104', 'stroke-opacity': 0.5,
      'stroke-width': 2.6, 'stroke-dasharray': '4 3', transform: 'translate(0.6 1)',
    }, g);
    svgEl('circle', {
      cx: p.x, cy: p.y, r: CUP_R - 5, fill: 'none', stroke: ref(DEF.goldThread),
      'stroke-width': 1.8, 'stroke-dasharray': '4 3', 'stroke-linecap': 'round',
    }, g);
    svgEl('circle', { cx: p.x, cy: p.y, r: CUP_R + 2, fill: 'none', stroke: ref(DEF.gold), 'stroke-width': 2.4 }, g);
  }

  /** Engraves file letters a-h above/below and ranks 1-8 left/right of the field. */
  private drawCoordinates(root: SVGSVGElement): void {
    const g = svgEl('g', { class: 'coords', filter: ref(DEF.engrave) }, root);
    const mid = ORIGIN / 2 + 4;
    for (let i = 0; i < 8; i++) {
      const x = ORIGIN + (i + 1) * CELL + CELL / 2;
      const y = ORIGIN + (i + 1) * CELL + CELL / 2;
      for (const ty of [mid, VIEW - mid]) {
        svgEl('text', { x, y: ty, class: 'coord' }, g).textContent = FILES[i];
      }
      for (const tx of [mid, VIEW - mid]) {
        svgEl('text', { x: tx, y, class: 'coord' }, g).textContent = String(8 - i);
      }
    }
  }

  /** Adds one transparent, clickable square per grid cell, each with a tooltip title. */
  private drawHitAreas(): void {
    const g = svgEl('g', { class: 'layer-hit' }, this.svg);
    for (let cell = 0; cell < SIZE * SIZE; cell++) {
      const p = cellCorner(cell);
      const rect = svgEl('rect', {
        x: p.x, y: p.y, width: CELL, height: CELL, fill: 'transparent', class: 'hit', 'data-cell': cell,
      }, g);
      this.hitTitles.set(cell, svgEl('title', {}, rect));
    }
  }

  // ---------------------------------------------------------------- input

  /** Routes a click on the SVG to the matching handler: arrow, cell, or background. */
  private onSvgClick(e: MouseEvent): void {
    const target = e.target as Element;
    const arrow = target.closest('[data-dir]');
    if (arrow) {
      const pointerType = (e as PointerEvent).pointerType ?? 'mouse';
      this.handlers.onArrowClick(Number(arrow.getAttribute('data-dir')), pointerType);
      return;
    }
    const hit = target.closest('[data-cell]');
    if (hit) {
      this.handlers.onCellClick(Number(hit.getAttribute('data-cell')));
      return;
    }
    this.handlers.onBackgroundClick();
  }

  // ---------------------------------------------------------------- dynamic layers

  /**
   * Redraws ownership tints, beads and tooltips for `state`. If `drop` is set,
   * the newest bead of that player in that cell gets a falling animation.
   */
  renderPosition(state: GameState, drop?: { cell: Cell; player: Player }): void {
    clearChildren(this.ownershipLayer);
    clearChildren(this.beadLayer);
    for (let cell = 0; cell < SIZE * SIZE; cell++) {
      const [d, l] = state.beads[cell];
      const owner = ownerOf(state, cell);
      if (owner !== null) this.drawOwnership(state, cell, owner);
      if (d + l > 0) {
        const dropPlayer = drop && drop.cell === cell ? drop.player : null;
        this.drawStack(cell, d, l, dropPlayer);
      }
      this.hitTitles.get(cell)!.textContent = this.describeCell(state, cell, owner);
    }
  }

  /** Builds the tooltip text for a cell: name, bead counts and owner. */
  private describeCell(state: GameState, cell: Cell, owner: Player | null): string {
    const [d, l] = state.beads[cell];
    const kind = isRing(cell) ? 'entry ring' : isWell(cell) ? 'well' : 'square';
    const parts = [`${cellName(cell)} (${kind})`];
    if (d + l > 0) parts.push(`Dark ${d} · Light ${l}`);
    if (owner !== null) {
      const tied = d === l && isWell(cell);
      parts.push(`owned by ${PLAYER_NAMES[owner]}${tied ? ' (tie: last sower)' : ''}`);
    }
    return parts.join(' — ');
  }

  /**
   * Marks a field square as owned: a soft tint on plain squares, a coloured
   * halo on wells (dashed when the well is tied and owned by its last sower).
   */
  private drawOwnership(state: GameState, cell: Cell, owner: Player): void {
    const p = cellCenter(cell);
    const corner = cellCorner(cell);
    const cls = owner === 0 ? 'own-dark' : 'own-light';
    svgEl('rect', {
      x: corner.x + 3, y: corner.y + 3, width: CELL - 6, height: CELL - 6, rx: 12, class: `own-tint ${cls}`,
    }, this.ownershipLayer);
    if (!isWell(cell)) return;
    const [d, l] = state.beads[cell];
    const tied = d === l;
    svgEl('circle', {
      cx: p.x, cy: p.y, r: CUP_R + 6.5, class: `own-halo ${cls}`,
      'stroke-dasharray': tied ? '5 4' : undefined,
    }, this.ownershipLayer);
    if (tied) {
      // A small pennant in the last sower's colour marks a tie-break owner.
      const g = svgEl('g', { transform: `translate(${p.x + 30} ${p.y - 30})`, class: 'tie-mark' }, this.ownershipLayer);
      svgEl('circle', { r: 7.5, fill: owner === 0 ? '#121216' : '#f4ecd9', stroke: ref(DEF.gold), 'stroke-width': 1.6 }, g);
      svgEl('text', { y: 3.2, class: `tie-text ${cls}` }, g).textContent = '=';
    }
  }

  /**
   * Draws a cell's beads: up to MAX_DRAWN_BEADS clustered spheres (dark first),
   * plus count badges when the stack is larger than that.
   */
  private drawStack(cell: Cell, dark: number, light: number, dropPlayer: Player | null): void {
    const p = cellCenter(cell);
    const total = dark + light;
    let showDark = dark;
    let showLight = light;
    if (total > MAX_DRAWN_BEADS) {
      if (dark === 0) showDark = 0;
      else if (light === 0) showDark = MAX_DRAWN_BEADS;
      else showDark = Math.min(MAX_DRAWN_BEADS - 1, Math.max(1, Math.round((MAX_DRAWN_BEADS * dark) / total)));
      showLight = MAX_DRAWN_BEADS - showDark;
    }
    const colours: Player[] = [...Array(showDark).fill(0), ...Array(showLight).fill(1)];
    const offsets = beadOffsets(colours.length);
    // Pair colours with slots by angle so each colour stays together in the cluster.
    const slots = offsets
      .map((o, i) => ({ o, key: colours.length > 1 ? Math.atan2(o.y, o.x) : i }))
      .sort((a, b) => a.key - b.key)
      .map((s, i) => ({ o: s.o, player: colours[i] }))
      .sort((a, b) => a.o.y - b.o.y);
    const dropIndex = dropPlayer === null ? -1 : slots.map((s) => s.player).lastIndexOf(dropPlayer);
    const g = svgEl('g', { transform: `translate(${p.x} ${p.y})` }, this.beadLayer);
    slots.forEach((s, i) => this.drawBead(g, s.o, s.player, i === dropIndex));
    if (total > MAX_DRAWN_BEADS) {
      if (dark > 0) this.drawBadge(g, -20, 0, dark);
      if (light > 0) this.drawBadge(g, 20, 1, light);
    }
  }

  /** Draws one glossy bead sphere with shadow and specular highlight at `o`. */
  private drawBead(parent: SVGGElement, o: Point, player: Player, dropping: boolean, ghost = false): void {
    const pos = svgEl('g', { transform: `translate(${o.x.toFixed(1)} ${o.y.toFixed(1)})` }, parent);
    const g = svgEl('g', { class: `bead${dropping ? ' bead-drop' : ''}${ghost ? ' bead-ghost' : ''}` }, pos);
    svgEl('ellipse', { cx: 2.5, cy: 5, rx: BEAD_R + 2, ry: BEAD_R * 0.85, fill: ref(DEF.beadShadow) }, g);
    svgEl('circle', {
      r: BEAD_R, fill: ref(player === 0 ? DEF.beadDark : DEF.beadLight),
      stroke: player === 0 ? '#6a7080' : '#8f7f60', 'stroke-width': player === 0 ? 0.9 : 0.6, 'stroke-opacity': player === 0 ? 0.75 : 0.6,
    }, g);
    if (player === 1) svgEl('circle', { r: BEAD_R - 0.5, fill: ref(DEF.beadIris) }, g);
    svgEl('ellipse', {
      cx: -4, cy: -5, rx: 4, ry: 2.6, transform: 'rotate(-30 -4 -5)',
      fill: '#fff', 'fill-opacity': player === 0 ? 0.75 : 0.95,
    }, g);
    svgEl('path', {
      d: `M ${-BEAD_R * 0.6} ${BEAD_R * 0.55} A ${BEAD_R * 0.85} ${BEAD_R * 0.85} 0 0 0 ${BEAD_R * 0.6} ${BEAD_R * 0.55}`,
      fill: 'none', stroke: player === 0 ? '#a9bbe0' : '#fff', 'stroke-opacity': player === 0 ? 0.55 : 0.5,
      'stroke-width': 1.3, 'stroke-linecap': 'round',
    }, g);
  }

  /** Draws a small count pill (dark or ivory) below a large stack. */
  private drawBadge(parent: SVGGElement, x: number, player: Player, count: number): void {
    const g = svgEl('g', { transform: `translate(${x} 30)`, class: `badge badge-${player === 0 ? 'dark' : 'light'}` }, parent);
    svgEl('rect', { x: -15, y: -10.5, width: 30, height: 21, rx: 10.5 }, g);
    svgEl('text', { y: 5.4 }, g).textContent = String(count);
  }

  /** Redraws highlights, selection, arrows, ghost preview and last-move marks. */
  renderOverlay(spec: OverlaySpec): void {
    clearChildren(this.highlightLayer);
    clearChildren(this.ghostLayer);
    clearChildren(this.arrowLayer);
    clearChildren(this.lastMoveLayer);
    this.drawLastMove(spec);
    for (const cell of spec.targets) {
      const p = cellCenter(cell);
      const r = isRing(cell) ? RING_SPOT_R + 2 : CUP_R + 4;
      svgEl('circle', { cx: p.x, cy: p.y, r, class: 'target-ring', filter: ref(DEF.glow) }, this.highlightLayer);
    }
    this.svg.classList.toggle('has-targets', spec.targets.length > 0);
    const hits = this.svg.querySelectorAll<SVGRectElement>('rect.hit');
    const targetSet = new Set(spec.targets);
    hits.forEach((h) => h.classList.toggle('clickable', targetSet.has(Number(h.dataset.cell))));
    if (spec.selected !== null) {
      const p = cellCenter(spec.selected);
      svgEl('circle', { cx: p.x, cy: p.y, r: CUP_R + 6, class: 'selected-ring', filter: ref(DEF.glow) }, this.highlightLayer);
      for (const a of spec.arrows) this.drawArrow(spec.selected, a, spec.ghost?.dir === a.dir);
    }
    if (spec.ghost) this.drawGhost(spec.selected, spec.ghost);
  }

  /** Draws faint marks for the previous turn: the placed bead's cell and the sow line. */
  private drawLastMove(spec: OverlaySpec): void {
    if (spec.lastPlace !== null) {
      const p = cellCenter(spec.lastPlace);
      svgEl('circle', { cx: p.x, cy: p.y, r: RING_SPOT_R + 4, class: 'last-place' }, this.lastMoveLayer);
    }
    if (spec.lastSow && spec.lastSow.path.length > 0) {
      const pts = [spec.lastSow.from, ...spec.lastSow.path].map(cellCenter);
      svgEl('polyline', { points: pts.map((q) => `${q.x},${q.y}`).join(' '), class: 'last-sow' }, this.lastMoveLayer);
      const a = pts[0];
      svgEl('circle', { cx: a.x, cy: a.y, r: 6, class: 'last-sow-origin' }, this.lastMoveLayer);
    }
  }

  /** Draws one gold direction arrow beside the selected cell. */
  private drawArrow(from: Cell, spec: ArrowSpec, active: boolean): void {
    const p = cellCenter(from);
    const [dr, dc] = DIRECTIONS[spec.dir];
    const dist = CELL * 0.66;
    const angle = (Math.atan2(dr, dc) * 180) / Math.PI;
    const g = svgEl('g', {
      transform: `translate(${p.x + dc * dist} ${p.y + dr * dist})`,
      class: `arrow${spec.enabled ? '' : ' disabled'}${active ? ' active' : ''}`,
      'data-dir': spec.enabled ? spec.dir : undefined,
    }, this.arrowLayer);
    svgEl('circle', { r: 22, class: 'arrow-hit' }, g);
    svgEl('circle', { r: 15.5, class: 'arrow-disc' }, g);
    svgEl('path', { d: 'M -7.5 0 H 6.5 M 1 -5.5 L 7 0 L 1 5.5', class: 'arrow-chevron', transform: `rotate(${angle})` }, g);
    if (spec.enabled) {
      /** Hover previews are for mouse/pen only; touch previews on the first tap instead. */
      const hoverable = (e: PointerEvent): boolean => e.pointerType === 'mouse' || e.pointerType === 'pen';
      g.addEventListener('pointerenter', (e) => { if (hoverable(e)) this.handlers.onArrowHover(spec.dir); });
      g.addEventListener('pointerleave', (e) => { if (hoverable(e)) this.handlers.onArrowHover(null); });
    }
  }

  /** Draws translucent beads and a dashed gold line where a previewed sow would land. */
  private drawGhost(from: Cell | null, ghost: NonNullable<OverlaySpec['ghost']>): void {
    const pts = (from !== null ? [from, ...ghost.path] : [...ghost.path]).map(cellCenter);
    svgEl('polyline', { points: pts.map((q) => `${q.x},${q.y}`).join(' '), class: 'ghost-line' }, this.ghostLayer);
    ghost.path.forEach((cell, i) => {
      const p = cellCenter(cell);
      svgEl('circle', { cx: p.x, cy: p.y, r: (isRing(cell) ? RING_SPOT_R : CUP_R) + 1, class: 'ghost-ring' }, this.ghostLayer);
      const g = svgEl('g', { transform: `translate(${p.x + 17} ${p.y - 17})` }, this.ghostLayer);
      this.drawBead(g, { x: 0, y: 0 }, ghost.player, false, true);
      svgEl('text', { x: -30, y: -11, class: 'ghost-index' }, g).textContent = String(i + 1);
    });
  }

  // ---------------------------------------------------------------- animation

  /**
   * Animates a sow: the mover's beads vanish from the origin, then drop one at
   * a time along the path. Stops early (without drawing) once `isStale()`
   * turns true, e.g. after New game or Undo.
   */
  async animateSow(prev: GameState, move: SowMove, isStale: () => boolean): Promise<void> {
    const me = prev.toMove;
    const count = prev.beads[move.from][me];
    const path = sowPath(move.from, move.dir, count) ?? [];
    const frame = cloneState(prev);
    frame.beads[move.from][me] = 0;
    this.renderOverlay(EMPTY_OVERLAY);
    this.renderPosition(frame);
    for (const cell of path) {
      await sleep(DROP_MS);
      if (isStale()) return;
      frame.beads[cell][me] += 1;
      frame.lastSower[cell] = me;
      this.renderPosition(frame, { cell, player: me });
    }
    await sleep(DROP_MS * 1.5);
  }

  /** Animates a placement by dropping the new bead into its ring cell. */
  async animatePlace(next: GameState, cell: Cell, player: Player, isStale: () => boolean): Promise<void> {
    this.renderOverlay(EMPTY_OVERLAY);
    this.renderPosition(next, { cell, player });
    await sleep(DROP_MS * 2);
    if (isStale()) return;
  }
}
