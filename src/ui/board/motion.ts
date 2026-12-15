/**
 * Animation helpers shared by the boards and the panel.
 *
 * DOM animations (panel, banner, board cross-fade) use Motion's tiny
 * `animateMini` (https://motion.dev), which hands the work to the browser's
 * Web Animations API, so it runs off the main thread and adds only ~2.5 KB.
 * The 3D board animates numbers rather than elements, which needs no library:
 * `tween` below is a small requestAnimationFrame loop with easing curves.
 *
 * Both honour the player's "reduce motion" setting in one place.
 */
import { animateMini } from 'motion';

/** True when the operating system asks for reduced motion. */
export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** An easing curve: maps linear progress 0..1 to eased progress. */
export type Easing = (t: number) => number;

/** Easing curves used across the game. */
export const EASE = {
  /** Smooth start and stop, for camera moves and hops. */
  inOut: ((t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)) as Easing,
  /** Fast decelerating start, for lifts. */
  out: ((t) => 1 - (1 - t) ** 3) as Easing,
  /** Falls in and overshoots slightly before settling, for a bead landing. */
  land: ((t) => {
    const c1 = 1.4;
    const c3 = c1 + 1;
    return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
  }) as Easing,
};

/**
 * Tweens progress from 0 to 1 over `ms` milliseconds, calling `onUpdate`
 * with the eased value on every animation frame (and always with exactly 1 at
 * the end). Resolves when done. With reduced motion it jumps to the end.
 */
export function tween(ms: number, ease: Easing, onUpdate: (t: number) => void): Promise<void> {
  if (prefersReducedMotion() || ms <= 0) {
    onUpdate(1);
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const start = performance.now();
    /** Advances the tween by one frame. */
    const frame = (now: number): void => {
      const t = Math.min(1, (now - start) / ms);
      onUpdate(t === 1 ? 1 : ease(t));
      if (t < 1) requestAnimationFrame(frame);
      else resolve();
    };
    requestAnimationFrame(frame);
  });
}

/**
 * Runs a Web Animations keyframe animation on `el` via Motion, unless reduced
 * motion is requested. Resolves when it finishes (immediately if skipped).
 */
export async function animateEl(
  el: Element,
  keyframes: Parameters<typeof animateMini>[1],
  options: Parameters<typeof animateMini>[2] = {},
): Promise<void> {
  if (prefersReducedMotion()) return;
  await animateMini(el, keyframes, options);
}
