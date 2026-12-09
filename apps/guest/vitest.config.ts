import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Unit tests of plain logic. The screens are covered by the Playwright journey in
    // apps/console/e2e, which runs against the built guest app.
    include: ['src/**/*.test.ts'],
  },
});
