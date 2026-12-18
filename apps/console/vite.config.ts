import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const GUEST_DEV_SERVER = 'http://localhost:5174';

// `pnpm dev:all` (scripts/dev.mjs): the browser talks to Vite on :5173, which forwards /api to
// the Worker on https://localhost:8787 (`ws: true` for the live-update WebSockets; its
// certificate is self-signed, hence `secure: false`) and the guest app's addresses (/t/<token>
// and its files under /g/) to the guest app's dev server on :5174. QR codes point to the
// Worker on this computer's network address (`GUEST_BASE_URL`, set by the script), so a phone
// on the same Wi-Fi can scan them.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: 'https://localhost:8787', ws: true, secure: false },
      '^/t/': { target: GUEST_DEV_SERVER },
      '^/g/': { target: GUEST_DEV_SERVER, ws: true },
    },
  },
  build: { sourcemap: true },
});
