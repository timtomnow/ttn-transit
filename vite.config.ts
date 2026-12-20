import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import fs from 'node:fs';
import path from 'node:path';

// Served at https://<user>.github.io/ttn-transit/ on GitHub Pages. The app is
// branded "Nansit", but the repo and base path stay `ttn-transit` (plan.md §8 #7).
// Vite uses this as the base for asset URLs and as `import.meta.env.BASE_URL`,
// which the router reads (main.tsx) to prefix all routes.
const BASE = '/ttn-transit/';

// GitHub Pages has no server-side rewrite, so a cold load of a client-side
// route (e.g. /ttn-transit/trips, or a hard refresh) returns 404 before the
// service worker exists. Pages serves 404.html for unknown paths, so we copy
// the built index.html to 404.html: the SPA then boots and the router takes over.
function spaPagesFallback(): Plugin {
  return {
    name: 'spa-pages-404-fallback',
    apply: 'build',
    closeBundle() {
      const index = path.resolve(import.meta.dirname, 'dist/index.html');
      const fallback = path.resolve(import.meta.dirname, 'dist/404.html');
      if (fs.existsSync(index)) fs.copyFileSync(index, fallback);
    },
  };
}

const pkg = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf8')) as {
  version: string;
};

export default defineConfig({
  base: BASE,
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [
    react(),
    VitePWA({
      // `prompt`, not `autoUpdate`: a new deploy is surfaced in-app (see
      // PwaUpdater) with a Refresh button instead of silently waiting.
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'favicon-32.png', 'apple-touch-icon.png'],
      manifest: {
        name: 'Nansit',
        short_name: 'Nansit',
        description:
          'Nanaimo buses: explore routes with live bus positions and save trips to see when your next bus is coming.',
        theme_color: '#0d9488',
        // Splash screen: the light background (Android builds it from this,
        // the name and the 512 icon).
        background_color: '#fafafa',
        display: 'standalone',
        orientation: 'portrait',
        start_url: BASE,
        scope: BASE,
        // "NANsit" wordmark (Phase 11): PNGs for Android/Chrome, SVG for
        // browsers that take it. Made once from public/icon*.svg.
        icons: [
          { src: `${BASE}icon-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: `${BASE}icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: `${BASE}icon-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: `${BASE}icon.svg`, sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      workbox: {
        // .mjs = MapLibre's web worker (Phase 5); it must be cached with the map chunk.
        globPatterns: ['**/*.{js,mjs,css,html,ico,png,svg,webp,woff2}'],
        // Generated GTFS data (Phase 1) changes nightly. It is runtime-cached,
        // not precached, so a data refresh doesn't trigger an app-update prompt.
        globIgnores: ['data/**'],
        runtimeCaching: [
          {
            // meta.json says which data version is current: network first, so a
            // refresh is noticed; falls back to cache offline.
            urlPattern: /\/data\/meta\.json(\?.*)?$/,
            handler: 'NetworkFirst',
            options: { cacheName: 'gtfs-meta', networkTimeoutSeconds: 4 },
          },
          {
            // Everything else is requested as file.json?v=<content hash>, so
            // a cached copy is always correct for its URL.
            urlPattern: /\/data\/.+\.json\?v=/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'gtfs-data',
              expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 45 },
            },
          },
          {
            // The place list (Phase 14): a hashed asset, so a cached copy is
            // always right for its URL. Fetched only when someone searches.
            urlPattern: /\/assets\/places-[\w-]+\.json$/,
            handler: 'CacheFirst',
            options: { cacheName: 'places', expiration: { maxEntries: 2 } },
          },
        ],
      },
    }),
    spaPagesFallback(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
    },
  },
  build: {
    // MapLibre is ~1.1 MB in its own lazy chunk (components/map), loaded only
    // when a map is shown. The main bundle stays well under the default 500 kB.
    chunkSizeWarningLimit: 1200,
  },
  server: {
    port: 5175,
  },
  preview: {
    port: 5175,
  },
});
