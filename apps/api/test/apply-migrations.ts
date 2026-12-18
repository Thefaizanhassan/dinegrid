import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';

// Runs before each test file, against that file's isolated D1. Already-applied migrations
// are skipped (tracked in d1_migrations, the same table Wrangler uses).
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
