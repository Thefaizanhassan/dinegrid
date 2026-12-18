import {
  fillLegal,
  isLegalSlug,
  LEGAL_FIELD_KEYS,
  LEGAL_PAGES,
  type AdminLegalDto,
  type AdminLegalPageDto,
  type LegalDetails,
  type LegalDetailsInput,
  type LegalPageDto,
  type LegalPageInput,
  type LegalPageSummaryDto,
  type LegalSlug,
} from '@dinegrid/shared';
import { eq, inArray } from 'drizzle-orm';
import { runBatch, type Database } from '../../db/client';
import { legalDetails, legalPages } from '../../db/schema';
import { errors } from '../../lib/errors';
import { auditEntry, type AuditActor } from '../audit/service';
import { DEFAULT_LEGAL } from './defaults';

/** Legal and information pages (D-219): platform-wide, read by anyone, edited by the Super Admin. */

type Row = typeof legalPages.$inferSelect;

async function rows(db: Database): Promise<Map<LegalSlug, Row>> {
  const all = await db.select().from(legalPages).all();
  return new Map(all.map((r) => [r.slug, r]));
}

export async function details(db: Database): Promise<LegalDetails> {
  const all = await db.select().from(legalDetails).all();
  return Object.fromEntries(all.map((r) => [r.key, r.value]));
}

function slugOf(slug: string): LegalSlug {
  if (!isLegalSlug(slug)) throw errors.notFound('Page');
  return slug;
}

function pageOf(slug: LegalSlug, row: Row | undefined) {
  const meta = LEGAL_PAGES.find((p) => p.slug === slug) ?? LEGAL_PAGES[0];
  return {
    slug,
    title: row?.title ?? meta.title,
    audience: meta.audience,
    updatedAt: row?.updatedAt ?? null,
    body: row?.body ?? DEFAULT_LEGAL[slug],
    edited: row !== undefined,
  };
}

export async function list(db: Database): Promise<LegalPageSummaryDto[]> {
  const saved = await rows(db);
  return LEGAL_PAGES.map(({ slug }) => {
    const p = pageOf(slug, saved.get(slug));
    return { slug, title: p.title, audience: p.audience, updatedAt: p.updatedAt };
  });
}

export async function page(db: Database, rawSlug: string): Promise<LegalPageDto> {
  const slug = slugOf(rawSlug);
  const [row, values] = await Promise.all([
    db.select().from(legalPages).where(eq(legalPages.slug, slug)).get(),
    details(db),
  ]);
  const p = pageOf(slug, row);
  const { body, missing } = fillLegal(p.body, values);
  return { slug, title: p.title, audience: p.audience, updatedAt: p.updatedAt, body, missing };
}

export async function adminView(db: Database): Promise<AdminLegalDto> {
  const [saved, values] = await Promise.all([rows(db), details(db)]);
  const pages: AdminLegalPageDto[] = LEGAL_PAGES.map(({ slug }) => {
    const p = pageOf(slug, saved.get(slug));
    return { ...p, missing: fillLegal(p.body, values).missing };
  });
  return { pages, details: values };
}

export async function setPage(
  db: Database,
  rawSlug: string,
  input: LegalPageInput,
  now: number,
  actor: AuditActor,
): Promise<AdminLegalDto> {
  const slug = slugOf(rawSlug);
  const row = {
    slug,
    title: input.title,
    body: input.body,
    updatedAt: now,
    updatedByUserId: actor.userId,
  };
  await runBatch(db, [
    db
      .insert(legalPages)
      .values(row)
      .onConflictDoUpdate({
        target: legalPages.slug,
        set: { title: row.title, body: row.body, updatedAt: now, updatedByUserId: actor.userId },
      }),
    auditEntry(
      db,
      actor,
      {
        tenantId: null,
        action: 'legal.page_set',
        entityType: 'legal_page',
        entityId: slug,
        data: { title: input.title, length: input.body.length },
      },
      now,
    ),
  ]);
  return adminView(db);
}

/** Back to DineGrid's starting text. */
export async function resetPage(
  db: Database,
  rawSlug: string,
  now: number,
  actor: AuditActor,
): Promise<AdminLegalDto> {
  const slug = slugOf(rawSlug);
  await runBatch(db, [
    db.delete(legalPages).where(eq(legalPages.slug, slug)),
    auditEntry(
      db,
      actor,
      {
        tenantId: null,
        action: 'legal.page_reset',
        entityType: 'legal_page',
        entityId: slug,
        data: {},
      },
      now,
    ),
  ]);
  return adminView(db);
}

/** Saves the details given; an empty or null value clears that detail. */
export async function setDetails(
  db: Database,
  input: LegalDetailsInput,
  now: number,
  actor: AuditActor,
): Promise<AdminLegalDto> {
  const set = LEGAL_FIELD_KEYS.filter((k) => input.values[k]);
  const cleared = LEGAL_FIELD_KEYS.filter((k) => k in input.values && !input.values[k]);
  const writes = set.map((key) => {
    const value = input.values[key] ?? '';
    return db
      .insert(legalDetails)
      .values({ key, value, updatedAt: now, updatedByUserId: actor.userId })
      .onConflictDoUpdate({
        target: legalDetails.key,
        set: { value, updatedAt: now, updatedByUserId: actor.userId },
      });
  });
  await runBatch(db, [
    ...writes,
    ...(cleared.length ? [db.delete(legalDetails).where(inArray(legalDetails.key, cleared))] : []),
    auditEntry(
      db,
      actor,
      {
        tenantId: null,
        action: 'legal.details_set',
        entityType: 'legal_page',
        entityId: 'details',
        data: { set, cleared },
      },
      now,
    ),
  ]);
  return adminView(db);
}
