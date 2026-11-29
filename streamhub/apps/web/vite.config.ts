import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The web app and the API share one origin (ADR-050): in production the API
// serves this build; in development Vite forwards /api and /health to the
// local API, so cookies, CSRF and the Origin check behave the same way.
const api = process.env.STREAMHUB_API_URL ?? 'http://127.0.0.1:4000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5273,
    strictPort: true,
    proxy: {
      '/api': { target: api },
      '/health': { target: api },
    },
  },
  build: {
    outDir: 'dist',
    // Maps for debugging builds, without a sourceMappingURL comment in the
    // served files (the image deletes the .map files).
    sourcemap: 'hidden',
    // hls.js (the largest dependency) is loaded only on lesson pages.
    chunkSizeWarningLimit: 700,
  },
});
