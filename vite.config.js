import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { relayPlugin } from './scripts/vite-relay.mjs';

// Multi-page app: operator console + projector output(s).
// appType 'mpa' => missing files in /public return a real 404 (no SPA fallback),
// so optional images / audio degrade gracefully in dev exactly like in production.
export default defineConfig({
  appType: 'mpa',
  // cross-browser / LAN sync for the outputs (see scripts/vite-relay.mjs)
  plugins: [relayPlugin()],
  base: './',
  // host: true -> also reachable from other machines on the LAN (projector PC)
  server: { port: 5173, strictPort: true, host: true },
  preview: { port: 4173, host: true },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, 'index.html'),
        operator: resolve(import.meta.dirname, 'operator.html'),
        stage: resolve(import.meta.dirname, 'stage.html'),
        scanner: resolve(import.meta.dirname, 'scanner.html'),
      },
    },
  },
});
