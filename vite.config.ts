import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

/**
 * Vite build config.
 * - Relative base so the built site works from any folder (GitHub Pages sub-path, or a static server).
 * - Tailwind CSS v4 runs as a Vite plugin and emits only the classes the source uses.
 * - The AI runs in an ES-module Web Worker.
 * - Three.js is only reached through a dynamic import (BoardSwitcher), so it is split into its
 *   own lazily loaded chunk and never delays the first paint.
 */
export default defineConfig({
  base: './',
  plugins: [tailwindcss()],
  worker: { format: 'es' },
  // The lazily loaded 3D chunk is ~630 KB raw / 160 KB gzipped; raise the warning limit to match.
  build: { target: 'es2022', chunkSizeWarningLimit: 700 },
});
