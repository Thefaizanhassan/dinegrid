// tenant-scope: platform — creates a new tenant; no tenant context exists yet.
import { eq } from 'drizzle-orm';
import type { Database } from '../../db/client';
import {
  memberships,
  tenants,
  users,
  type NewMembership,
  type NewTenant,
  type NewUser,
} from '../../db/schema';

export async function slugExists(db: Database, slug: string): Promise<boolean> {
  const row = await db.select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, slug)).get();
  return row !== undefined;
}

export async function emailExists(db: Database, email: string): Promise<boolean> {
  const row = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).get();
  return row !== undefined;
}

export const insertTenant = (db: Database, row: NewTenant) => db.insert(tenants).values(row);
export const insertUser = (db: Database, row: NewUser) => db.insert(users).values(row);
export const insertMembership = (db: Database, row: NewMembership) =>
  db.insert(memberships).values(row);
