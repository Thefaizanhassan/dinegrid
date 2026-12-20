import type { NewTenant, NewUser } from '../../src/db/schema';
import { newId } from '../../src/lib/id';

/**
 * Valid rows for tests. Each call returns unique ids, slugs and emails, so tests in the same
 * file (which share one D1) never collide. Pass overrides for the fields a test cares about.
 */

// Safely in the past, so rows the app later updates (with the real or a test clock) stay valid.
const NOW = Date.UTC(2026, 0, 1);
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
    // Verified unless a test says otherwise (D-227).
    emailVerifiedAt: NOW,
    status: 'active',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}
