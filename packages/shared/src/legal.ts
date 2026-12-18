import { z } from 'zod';

/**
 * Legal and information pages (D-219). DineGrid ships a starting text for each page; the
 * Super Admin edits it and fills in the operator's details (legal name, addresses, contacts)
 * once. A `{{key}}` in a page is replaced by that detail; a detail not yet filled in shows as
 * `⟦Label⟧` so nobody mistakes the starting text for finished, reviewed terms.
 */
export const LEGAL_PAGES = [
  { slug: 'terms', title: 'Terms of Service', audience: 'everyone' },
  { slug: 'privacy', title: 'Privacy Policy', audience: 'everyone' },
  { slug: 'cookies', title: 'Cookie Policy', audience: 'everyone' },
  { slug: 'data-security', title: 'Data Processing and Security', audience: 'restaurants' },
  { slug: 'refunds', title: 'Refund and Cancellation Policy', audience: 'everyone' },
  { slug: 'acceptable-use', title: 'Acceptable Use Policy', audience: 'restaurants' },
  { slug: 'integrations', title: 'Integration Policy for Restaurants', audience: 'restaurants' },
  { slug: 'contact', title: 'Contact and Support', audience: 'everyone' },
  { slug: 'about', title: 'About DineGrid', audience: 'everyone' },
  { slug: 'disclaimer', title: 'Disclaimer', audience: 'everyone' },
] as const;
export type LegalSlug = (typeof LEGAL_PAGES)[number]['slug'];
export type LegalAudience = (typeof LEGAL_PAGES)[number]['audience'];
export const LEGAL_SLUGS = LEGAL_PAGES.map((p) => p.slug) as unknown as readonly [
  LegalSlug,
  ...LegalSlug[],
];

export const LEGAL_FIELDS = {
  company_name: 'Company legal name',
  company_id: 'Company registration number (CIN or similar)',
  registered_address: 'Registered office address',
  support_email: 'Support email',
  support_phone: 'Support phone',
  support_hours: 'Support hours',
  grievance_officer: 'Grievance officer name',
  grievance_email: 'Grievance officer email',
  privacy_email: 'Privacy contact email',
  security_email: 'Security contact email',
  governing_city: 'City for courts and jurisdiction',
  effective_date: 'Effective date of these pages',
  data_retention: 'How long account data is kept after an account closes',
  refund_days: 'Days within which a subscription refund may be asked for',
  hosting_regions: 'Where data is hosted (regions)',
} as const;
export type LegalField = keyof typeof LEGAL_FIELDS;
export const LEGAL_FIELD_KEYS = Object.keys(LEGAL_FIELDS) as LegalField[];
export type LegalDetails = Partial<Record<LegalField, string>>;

const PLACEHOLDER = /\{\{\s*([a-z_]+)\s*\}\}/g;

export function isLegalSlug(slug: string): slug is LegalSlug {
  return (LEGAL_SLUGS as readonly string[]).includes(slug);
}

/** The details a page asks for, in the order they first appear. */
export function legalFieldsIn(body: string): LegalField[] {
  const seen = new Set<LegalField>();
  for (const m of body.matchAll(PLACEHOLDER)) {
    const key = m[1] as LegalField;
    if (key in LEGAL_FIELDS) seen.add(key);
  }
  return [...seen];
}

/** The page as published: details filled in, missing ones marked ⟦Label⟧. */
export function fillLegal(
  body: string,
  details: LegalDetails,
): { body: string; missing: string[] } {
  const missing = new Set<string>();
  const filled = body.replace(PLACEHOLDER, (whole, key: string) => {
    if (!(key in LEGAL_FIELDS)) return whole;
    const value = details[key as LegalField]?.trim();
    if (value) return value;
    const label = LEGAL_FIELDS[key as LegalField];
    missing.add(label);
    return `⟦${label}⟧`;
  });
  return { body: filled, missing: [...missing] };
}

const text = (max: number) => z.string().trim().min(1).max(max);
export const legalPageInputSchema = z.strictObject({
  title: text(120),
  body: text(60_000),
});
export type LegalPageInput = z.infer<typeof legalPageInputSchema>;

export const legalDetailsInputSchema = z.strictObject({
  values: z.strictObject(
    Object.fromEntries(
      LEGAL_FIELD_KEYS.map((k) => [k, z.string().trim().max(300).nullable().optional()]),
    ) as Record<LegalField, z.ZodOptional<z.ZodNullable<z.ZodString>>>,
  ),
});
export type LegalDetailsInput = z.infer<typeof legalDetailsInputSchema>;

export type LegalPageSummaryDto = {
  slug: LegalSlug;
  title: string;
  audience: LegalAudience;
  updatedAt: number | null;
};
export type LegalPageDto = LegalPageSummaryDto & { body: string; missing: string[] };
export type AdminLegalPageDto = LegalPageSummaryDto & {
  /** As saved, with `{{key}}` placeholders. */
  body: string;
  edited: boolean;
  missing: string[];
};
export type AdminLegalDto = { pages: AdminLegalPageDto[]; details: LegalDetails };
