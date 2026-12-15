/**
 * Self-play tests: complete games between AI levels must finish with a
 * valid result, and medium must beat easy in most games. All games are
 * seeded so the suite is reproducible.
 */
import { describe, expect, it } from 'vitest';
import { playGame } from './helpers';

describe('self-play', () => {
  it('easy vs medium: 10 games (alternating colours) all finish, medium wins most', () => {
    let mediumWins = 0;
    for (let g = 0; g < 10; g++) {
      const mediumDark = g % 2 === 0;
      const { result, turns } = playGame(mediumDark ? 'medium' : 'easy', mediumDark ? 'easy' : 'medium', 500 + g);
      expect(['wells', 'squares', 'beads', 'draw']).toContain(result.reason);
      expect(turns).toBeLessThanOrEqual(76);
      if (result.winner !== null && (result.winner === 0) === mediumDark) mediumWins++;
    }
    expect(mediumWins).toBeGreaterThanOrEqual(7);
  }, 60_000);

  it('hard (short time budget) vs easy finishes with a result', () => {
    const { result } = playGame('hard', 'easy', 77, 2, { hard: { timeMs: 100 } });
    expect(result).not.toBeNull();
  }, 60_000);
});
