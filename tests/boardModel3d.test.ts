/**
 * Tests for the 3D board's cup geometry (src/ui/board/three/boardModel.ts):
 * the bowl's shape and the polar UVs that turn a banded texture into the
 * concentric rings of a turned cup.
 */
import { describe, expect, it } from 'vitest';
import { bowlGeometry } from '../src/ui/board/three/boardModel';
import { CUP_DEPTH, CUP_RADIUS, cupSurfaceY } from '../src/ui/board/three/layout';

describe('bowlGeometry', () => {
  const geo = bowlGeometry(CUP_RADIUS, CUP_DEPTH);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;

  it('spans the opening, from the rim at y = 0 down to -depth at the centre', () => {
    geo.computeBoundingBox();
    const box = geo.boundingBox!;
    expect(box.max.x).toBeCloseTo(CUP_RADIUS, 3);
    expect(box.max.y).toBeCloseTo(0, 6);
    expect(box.min.y).toBeCloseTo(-CUP_DEPTH, 6);
  });

  it('matches the surface the bead layout uses', () => {
    for (let i = 0; i < pos.count; i++) {
      const d = Math.hypot(pos.getX(i), pos.getZ(i));
      expect(pos.getY(i)).toBeCloseTo(cupSurfaceY(d), 5);
    }
  });

  it('maps v to the distance from the centre and u to the angle', () => {
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      expect(uv.getY(i)).toBeCloseTo(Math.hypot(x, z) / CUP_RADIUS, 5);
      if (Math.hypot(x, z) > 1e-6) expect(uv.getX(i)).toBeCloseTo(Math.atan2(z, x) / (2 * Math.PI) + 0.5, 5);
    }
  });
});
