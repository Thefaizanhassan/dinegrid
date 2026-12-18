import { describe, expect, it } from 'vitest';
import {
  fillLegal,
  isLegalSlug,
  LEGAL_PAGES,
  legalDetailsInputSchema,
  legalFieldsIn,
  legalPageInputSchema,
} from './legal';

describe('legal pages', () => {
  it('fills details and marks what is missing', () => {
    const body =
      'Run by {{company_name}} ({{ company_id }}). Write to {{support_email}}. {{unknown}}';
    const r = fillLegal(body, { company_name: 'Acme Foods Pvt Ltd', support_email: '  ' });
    expect(r.body).toBe(
      'Run by Acme Foods Pvt Ltd (⟦Company registration number (CIN or similar)⟧). Write to ⟦Support email⟧. {{unknown}}',
    );
    expect(r.missing).toEqual(['Company registration number (CIN or similar)', 'Support email']);
    expect(legalFieldsIn(body)).toEqual(['company_name', 'company_id', 'support_email']);
  });
  it('knows its pages and checks input', () => {
    expect(LEGAL_PAGES).toHaveLength(10);
    expect(isLegalSlug('privacy')).toBe(true);
    expect(isLegalSlug('../etc')).toBe(false);
    expect(legalPageInputSchema.safeParse({ title: ' ', body: 'x' }).success).toBe(false);
    expect(legalPageInputSchema.safeParse({ title: 'T', body: 'x', extra: 1 }).success).toBe(false);
    expect(
      legalDetailsInputSchema.safeParse({ values: { company_name: 'A', support_email: null } })
        .success,
    ).toBe(true);
    expect(legalDetailsInputSchema.safeParse({ values: { password: 'x' } }).success).toBe(false);
    expect(
      legalDetailsInputSchema.safeParse({ values: { company_name: 'x'.repeat(301) } }).success,
    ).toBe(false);
  });
});
