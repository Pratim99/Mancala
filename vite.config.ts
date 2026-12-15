import tailwindcss from '@tailwindcss/vite';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { headersFile } from './deploy/headers.ts';

/**
 * Writes `dist/_headers` (security and caching headers for Cloudflare Pages)
 * from deploy/headers.ts, using this build's Supabase URL and Turnstile setting.
 */
function securityHeaders(env: Record<string, string>): Plugin {
  return {
    name: 'five-wells-security-headers',
    apply: 'build',
    /** Adds the generated file to the build output. */
    generateBundle() {
      const online = Boolean(env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY);
      this.emitFile({
        type: 'asset',
        fileName: '_headers',
        source: headersFile({
          supabaseUrl: online ? env.VITE_SUPABASE_URL : null,
          turnstile: online && Boolean(env.VITE_TURNSTILE_SITE_KEY),
        }),
      });
    },
  };
}

/**
 * Vite build config.
 * - Relative base so the built site works from any folder (Cloudflare Pages, a GitHub Pages sub-path,
 *   or any static server).
 * - Tailwind CSS v4 runs as a Vite plugin and emits only the classes the source uses.
 * - The AI runs in an ES-module Web Worker.
 * - Three.js is only reached through a dynamic import (BoardSwitcher), so it is split into its
 *   own lazily loaded chunk and never delays the first paint.
 * - Every build also writes `_headers` with the site's security headers (see deploy/headers.ts).
 */
export default defineConfig(({ mode }) => {
  // Same values the app sees through import.meta.env: .env files plus the process environment.
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...pickVite(process.env) };
  return {
    base: './',
    plugins: [tailwindcss(), securityHeaders(env)],
    worker: { format: 'es' },
    // The lazily loaded 3D chunk is ~630 KB raw / 160 KB gzipped; raise the warning limit to match.
    build: { target: 'es2022', chunkSizeWarningLimit: 700 },
  };
});

/** The VITE_* variables from the process environment, as plain strings. */
function pickVite(source: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) if (key.startsWith('VITE_') && value) out[key] = value;
  return out;
}
