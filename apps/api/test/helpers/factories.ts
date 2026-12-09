import type { NewTenant, NewUser } from '../../src/db/schema';
import { newId } from '../../src/lib/id';

/**
 * Valid rows for tests. Each call returns unique ids, slugs and emails, so tests in the same
 * file (which share one D1) never collide. Pass overrides for the fields a test cares about.
 */

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

export function tenantRow(overrides: Partial<NewTenant> = {}): NewTenant {
  return {
    id: newId(),
    slug: `test-${unique()}`,
    name: 'Test Restaurant',
    status: 'active',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

export function userRow(overrides: Partial<NewUser> = {}): NewUser {
  return {
    id: newId(),
    email: `user-${unique()}@example.com`,
    displayName: 'Test User',
    status: 'active',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}
