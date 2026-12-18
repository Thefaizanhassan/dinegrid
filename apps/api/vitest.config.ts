import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// Tests run inside the real Workers runtime (workerd), using the bindings from wrangler.jsonc.
// Each test file gets its own isolated local D1; test/apply-migrations.ts applies every
// migration to it first, so tests always run against the committed schema.
export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          // Test values for the vars in wrangler.jsonc (whose committed values are production's).
          APP_ENV: 'test',
          ALLOWED_ORIGINS: 'http://localhost:5173',
          // Tests that send codes pass their own sender (test/helpers/http.ts) or turn on `dev`.
          OTP_PROVIDER: '',
          // A test-only key for encrypting restaurants' gateway secrets (never used elsewhere).
          PAYMENT_CREDENTIALS_KEY: 'dGVzdC1vbmx5LWtleS1mb3ItZGluZWdyaWQtdGVzdHM=',
          TEST_MIGRATIONS: await readD1Migrations(path.join(import.meta.dirname, 'migrations')),
        },
        // A second, empty database for tests that apply migrations one at a time to check
        // that a migration keeps existing rows (src/db/migration-data.test.ts).
        d1Databases: { MIGRATION_DB: 'migration-data-check' },
      },
    })),
  ],
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    setupFiles: ['./test/apply-migrations.ts'],
  },
});
