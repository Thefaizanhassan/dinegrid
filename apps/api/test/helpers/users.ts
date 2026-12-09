import { env } from 'cloudflare:workers';
import { createDb } from '../../src/db/client';
import { users, type NewUser } from '../../src/db/schema';
import { hashPassword } from '../../src/modules/auth/password';
import { userRow } from './factories';

export const TEST_PASSWORD = 'correct horse battery';

/** Inserts a user who can sign in with `password`. */
export async function createUser(
  overrides: Partial<NewUser> & { password?: string; iterations?: number } = {},
) {
  const { password = TEST_PASSWORD, iterations, ...rest } = overrides;
  const row = userRow({ passwordHash: await hashPassword(password, iterations), ...rest });
  await createDb(env.DB).insert(users).values(row);
  return { ...row, password };
}
