/**
 * Board geometry in SVG user units: where each grid cell sits inside the
 * 1000 x 1000 viewBox, plus the sizes of cups, beads and arrows. Keeping these
 * numbers in one place lets the renderer and the animations agree.
 */
import { SIZE, colOf, rowOf, type Cell } from '../../core';

/** The square viewBox edge length. */
export const VIEW = 1000;

/** Edge length of one grid cell. */
export const CELL = 88;

/** Top-left corner of the 10 x 10 grid (the engraved margin is outside it). */
export const ORIGIN = (VIEW - CELL * SIZE) / 2;

/** Radius of a carved cup / well in the field. */
export const CUP_R = 36;

/** Radius of the highlight ring drawn around a ring cell. */
export const RING_SPOT_R = 31;

/** Outer radius of the small brass cup set into each ring cell. */
export const BRASS_CUP_R = 21;

/** Radius of one bead sphere. */
export const BEAD_R = 12;

/** Most beads drawn individually in one cell; larger stacks get count badges. */
export const MAX_DRAWN_BEADS = 6;

/** A point in SVG user units. */
export interface Point {
  x: number;
  y: number;
}

/** Returns the centre of a cell in SVG user units. */
export function cellCenter(cell: Cell): Point {
  return {
    x: ORIGIN + colOf(cell) * CELL + CELL / 2,
    y: ORIGIN + rowOf(cell) * CELL + CELL / 2,
  };
}

/** Returns the top-left corner of a cell in SVG user units. */
export function cellCorner(cell: Cell): Point {
  return { x: ORIGIN + colOf(cell) * CELL, y: ORIGIN + rowOf(cell) * CELL };
}

/**
 * Offsets (relative to the cup centre) for drawing `n` beads clustered in a
 * cup, n = 1..MAX_DRAWN_BEADS. Sorted top to bottom so lower beads overlap
 * upper ones, which reads as depth.
 */
export function beadOffsets(n: number): Point[] {
  /** Spreads `count` points evenly on a circle of `radius`, starting at angle `start`. */
  const ring = (count: number, radius: number, start: number): Point[] =>
    Array.from({ length: count }, (_, i) => {
      const a = start + (i * 2 * Math.PI) / count;
      return { x: Math.cos(a) * radius, y: Math.sin(a) * radius };
    });
  let pts: Point[];
  switch (n) {
    case 0: pts = []; break;
    case 1: pts = [{ x: 0, y: 0 }]; break;
    case 2: pts = [{ x: -11, y: 1 }, { x: 11, y: -1 }]; break;
    case 3: pts = ring(3, 13, -Math.PI / 2); break;
    case 4: pts = ring(4, 15, -Math.PI / 4); break;
    case 5: pts = ring(5, 17, -Math.PI / 2); break;
    default: pts = [{ x: 0, y: 0 }, ...ring(5, 21, -Math.PI / 2)]; break;
  }
  return pts.sort((a, b) => a.y - b.y);
}
