/**
 * Recognises SQLite constraint violations raised through D1 (and wrapped by Drizzle),
 * so services can turn them into precise client errors, e.g. a duplicate slug → 409.
 *
 * D1 reports them as messages such as
 *   "D1_ERROR: UNIQUE constraint failed: tenants.slug: SQLITE_CONSTRAINT"
 *   "D1_ERROR: CHECK constraint failed: tenants_slug_check: SQLITE_CONSTRAINT"
 * Drizzle wraps the original error as `cause`, so the whole cause chain is searched.
 */

export type ConstraintKind = 'unique' | 'check' | 'not_null' | 'foreign_key' | 'primary_key';

export type ConstraintViolation = {
  kind: ConstraintKind;
  /** `table.column[, table.column]` for UNIQUE/NOT NULL, the constraint name for CHECK; may be empty. */
  target: string;
};

const PATTERNS: [ConstraintKind, RegExp][] = [
  ['unique', /UNIQUE constraint failed: ([^:]+)/],
  ['primary_key', /PRIMARY KEY constraint failed: ([^:]+)/],
  ['check', /CHECK constraint failed: ([^:]+)/],
  ['not_null', /NOT NULL constraint failed: ([^:]+)/],
  ['foreign_key', /FOREIGN KEY constraint failed()/],
];

function messagesOf(error: unknown): string[] {
  const messages: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth++) {
    messages.push(current.message);
    current = current.cause;
  }
  return messages;
}

export function constraintViolation(error: unknown): ConstraintViolation | null {
  for (const message of messagesOf(error)) {
    for (const [kind, pattern] of PATTERNS) {
      const match = pattern.exec(message);
      if (match) return { kind, target: (match[1] ?? '').trim() };
    }
  }
  return null;
}

/** True when `error` is a UNIQUE (or primary key) violation on the given `table.column`. */
export function isUniqueViolation(error: unknown, target: string): boolean {
  const violation = constraintViolation(error);
  return (
    violation !== null &&
    (violation.kind === 'unique' || violation.kind === 'primary_key') &&
    violation.target.split(',').some((t) => t.trim() === target)
  );
}
