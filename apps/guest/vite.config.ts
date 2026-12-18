import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * Serves the guest app's page for every QR address `/t/<token>` in development, as the
 * Worker does in production (`modules/guest/routes.ts`). The address stays as it is: the
 * page reads the token from it.
 */
function qrAddresses(): Plugin {
  return {
    name: 'dinegrid-qr-addresses',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url && /^\/t\/[^/?#]+\/?(\?.*)?$/.test(req.url)) req.url = '/g/';
        next();
      });
    },
  };
}

/**
 * The guest app: what a table's QR code opens on a guest's phone (Task 2.6). Kept apart from
 * the console so phones download only this small bundle.
 *
 * Built into the console's dist under /g/. The console's build empties dist, so it runs this
 * build after its own: every console build is complete. The Worker answers every QR address
 * /t/<token> with /g/index.html (wrangler.jsonc).
 *
 * In `pnpm dev:all` it runs on :5174 under the same /g/ base, and the console's dev server
 * (:5173) forwards /t/ and /g/ here. /api, and the live-update WebSocket under it, go to the
 * Worker on https://localhost:8787. Phones scan codes that point to the Worker on the network
 * address, which serves this app's build (kept current by `vite build --watch`).
 */
export default defineConfig({
  plugins: [react(), qrAddresses()],
  base: '/g/',
  server: {
    port: 5174,
    strictPort: true,
    proxy: { '/api': { target: 'https://localhost:8787', ws: true, secure: false } },
  },
  build: { outDir: '../console/dist/g', emptyOutDir: true, sourcemap: true },
});
