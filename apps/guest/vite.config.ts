import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * The guest app: what a table's QR code opens on a guest's phone (Task 2.6). Kept apart from
 * the console so phones download only this small bundle.
 *
 * Built into the console's dist under /g/ (build the console first: its build empties dist).
 * The Worker answers every QR address /t/<token> with /g/index.html (wrangler.jsonc). In
 * development, `pnpm dev` serves it on :5174 at /t/<token> and forwards /api to the Worker,
 * whose `pnpm dev` prints QR codes for this address (GUEST_BASE_URL); `ws: true` forwards the
 * live-update WebSocket (/api/v1/realtime/guest) too.
 */
export default defineConfig(({ command }) => ({
  plugins: [react()],
  base: command === 'build' ? '/g/' : '/',
  server: {
    port: 5174,
    strictPort: true,
    proxy: { '/api': { target: 'http://localhost:8787', ws: true } },
  },
  build: { outDir: '../console/dist/g', emptyOutDir: true, sourcemap: true },
}));
