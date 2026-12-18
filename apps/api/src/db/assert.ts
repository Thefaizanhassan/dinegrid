import { sql, type SQL } from 'drizzle-orm';
import type { Database } from './client';
import { constraintViolation } from './errors';
import { batchAssertions } from './schema';

/**
 * A batch statement that aborts the whole batch when `condition` is false at the moment
 * it runs (see schema/system.ts). Put it before the statements it protects.
 */
export function batchAssertion(db: Database, name: string, condition: SQL) {
  return db.insert(batchAssertions).select(sql`SELECT ${name} WHERE NOT (${condition})`);
}

/** True when a batch failed because one of its assertions did not hold. */
export function isBatchAssertionFailure(error: unknown): boolean {
  const violation = constraintViolation(error);
  return violation?.kind === 'check' && violation.target === 'batch_assertions_never';
}
