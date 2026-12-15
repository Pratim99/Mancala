import { defineConfig } from 'vite';

// Relative base so the built site works from any folder (or straight from disk via a static server).
export default defineConfig({
  base: './',
  worker: { format: 'es' },
});
