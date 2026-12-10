import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `pnpm dev` here and `pnpm --filter @dinegrid/api dev` side by side: the browser talks to
// Vite on :5173, which forwards /api to the Worker on :8787 (ALLOWED_ORIGINS permits it).
// `ws: true` forwards the live-update WebSockets too (/api/v1/realtime/…). In production
// the Worker serves the built files itself (same origin, wrangler.jsonc).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': { target: 'http://localhost:8787', ws: true } },
  },
  build: { sourcemap: true },
});
