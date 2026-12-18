import type { D1Migration } from 'cloudflare:test';

// Test-only bindings. Visible to the test type-check only (test/tsconfig.json),
// never to the application build.
declare global {
  namespace Cloudflare {
    interface Env {
      /** The committed migrations, read by vitest.config.ts. */
      TEST_MIGRATIONS: D1Migration[];
      /** An empty D1 for applying migrations one at a time (vitest.config.ts). */
      MIGRATION_DB: D1Database;
    }
  }
}
