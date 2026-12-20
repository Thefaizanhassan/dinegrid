import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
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

let inviteeSeq = 0;
/** The name and mobile number an invitation needs (D-227); unique within a test run. */
export function invitee() {
  inviteeSeq += 1;
  const rand = Math.floor(Math.random() * 1e4)
    .toString()
    .padStart(4, '0');
  return {
    name: `Staff ${inviteeSeq}`,
    phone: `+919${rand}${inviteeSeq.toString().padStart(5, '0')}`,
  };
}

/** Marks an account's email address verified, as opening the emailed link would. */
export async function markEmailVerified(email: string) {
  await createDb(env.DB)
    .update(users)
    .set({ emailVerifiedAt: Date.now() })
    .where(eq(users.email, email.toLowerCase()));
}
