import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Unit tests of plain logic. Screens are covered by the Playwright tests in e2e/.
    include: ['src/**/*.test.ts'],
  },
});
