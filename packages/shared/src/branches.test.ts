import { describe, expect, it } from 'vitest';
import {
  createBranchSchema,
  gstinCheckCharacter,
  GSTIN_STATE_MISMATCH,
  INDIAN_STATES,
  isValidGstin,
  updateBranchSchema,
  updateBranchSettingsSchema,
} from './branches';

const VALID_GSTIN = '27AAPFU0939F1ZV'; // Maharashtra; widely published sample

const branch = {
  name: ' Koramangala ',
  code: ' blr-01 ',
  addressLine1: '80 Feet Road',
  city: 'Bengaluru',
  stateCode: '29',
  postalCode: '560034',
};

describe('isValidGstin', () => {
  it('accepts GSTINs with a correct check character', () => {
    expect(isValidGstin(VALID_GSTIN)).toBe(true);
    expect(isValidGstin('29AAGCB7383J1Z4')).toBe(true);
  });

  it('rejects a wrong check character, bad layout or lower case', () => {
    expect(isValidGstin('27AAPFU0939F1ZW')).toBe(false);
    expect(isValidGstin('27AAPFU0939F1YV')).toBe(false); // 14th char must be Z
    expect(isValidGstin('27AAPF00939F1ZV')).toBe(false); // PAN layout
    expect(isValidGstin(VALID_GSTIN.toLowerCase())).toBe(false);
    expect(isValidGstin(VALID_GSTIN.slice(0, 14))).toBe(false);
  });

  it('detects any single-character change in the first 14 characters', () => {
    const charset = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    for (let i = 0; i < 14; i++) {
      for (const c of charset) {
        if (c === VALID_GSTIN[i]) continue;
        const changed = VALID_GSTIN.slice(0, i) + c + VALID_GSTIN.slice(i + 1);
        expect(gstinCheckCharacter(changed)).not.toBe('V');
      }
    }
  });
});

describe('createBranchSchema', () => {
  it('normalises the code and trims text', () => {
    expect(createBranchSchema.parse(branch)).toEqual({
      ...branch,
      name: 'Koramangala',
      code: 'BLR-01',
    });
  });

  it('accepts a GSTIN for the same state (upper-casing it) and rejects another state', () => {
    const ok = createBranchSchema.parse({
      ...branch,
      stateCode: '27',
      gstin: VALID_GSTIN.toLowerCase(),
    });
    expect(ok.gstin).toBe(VALID_GSTIN);
    const mismatch = createBranchSchema.safeParse({ ...branch, gstin: VALID_GSTIN });
    expect(mismatch.error?.issues).toEqual([
      expect.objectContaining({ path: ['gstin'], message: GSTIN_STATE_MISMATCH }),
    ]);
  });

  it.each([
    ['code', 'B'],
    ['code', 'BLR--01'],
    ['code', 'BLR_01'],
    ['stateCode', '25'],
    ['stateCode', '99'],
    ['postalCode', '060034'],
    ['postalCode', '56003'],
    ['gstin', '27AAPFU0939F1ZW'],
    ['phone', '080-12345678'],
    ['name', ''],
  ])('rejects an invalid %s (%j)', (field, value) => {
    const result = createBranchSchema.safeParse({ ...branch, [field]: value });
    expect(result.error?.issues.map((i) => i.path.join('.'))).toContain(field);
  });

  it('rejects unknown fields such as tenantId or status', () => {
    expect(createBranchSchema.safeParse({ ...branch, tenantId: 'x' }).success).toBe(false);
    expect(createBranchSchema.safeParse({ ...branch, status: 'archived' }).success).toBe(false);
  });

  it('offers no retired state codes', () => {
    const codes = INDIAN_STATES.map(([code]) => code as string);
    expect(codes).not.toContain('25');
    expect(codes).not.toContain('28');
    expect(new Set(codes).size).toBe(codes.length);
  });
});

describe('updateBranchSchema', () => {
  it('accepts partial updates and null to clear optional fields', () => {
    expect(updateBranchSchema.parse({ gstin: null, addressLine2: '' })).toEqual({
      gstin: null,
      addressLine2: null,
    });
  });

  it('rejects an empty update', () => {
    expect(updateBranchSchema.safeParse({}).success).toBe(false);
  });
});

describe('updateBranchSettingsSchema', () => {
  it('takes one of the confirmation modes and nothing else', () => {
    expect(updateBranchSettingsSchema.parse({ orderConfirmation: 'auto' })).toEqual({
      orderConfirmation: 'auto',
    });
    expect(updateBranchSettingsSchema.safeParse({ orderConfirmation: 'staff' }).success).toBe(true);
    expect(updateBranchSettingsSchema.safeParse({}).success).toBe(false);
    expect(updateBranchSettingsSchema.safeParse({ orderConfirmation: 'Auto' }).success).toBe(false);
    expect(
      updateBranchSettingsSchema.safeParse({ orderConfirmation: 'auto', extra: 1 }).success,
    ).toBe(false);
  });
});
