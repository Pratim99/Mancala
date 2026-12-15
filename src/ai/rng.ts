/**
 * Tiny seeded pseudo-random number generator (mulberry32) so AI behaviour
 * can be made reproducible in tests and self-play benchmarks.
 */

/** A function returning uniformly distributed numbers in [0, 1). */
export type Rng = () => number;

/** Creates a mulberry32 generator from a 32-bit integer seed. */
export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  /** Advances the state and returns the next number in [0, 1). */
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Returns a fresh random 32-bit seed (non-deterministic). */
export function randomSeed(): number {
  return Math.floor(Math.random() * 0x100000000) >>> 0;
}
