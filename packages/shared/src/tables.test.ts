import { describe, expect, it } from 'vitest';
import {
  createFloorSchema,
  createTableSchema,
  QR_TOKEN_PATTERN,
  tableCodeSchema,
  updateFloorSchema,
  updateTableSchema,
} from './tables';

const FLOOR_ID = '01a25819-9000-7000-8000-000000000001';

describe('tableCodeSchema', () => {
  it('trims and upper-cases codes', () => {
    expect(tableCodeSchema.parse(' t1 ')).toBe('T1');
    expect(tableCodeSchema.parse('patio-3')).toBe('PATIO-3');
    expect(tableCodeSchema.parse('X'.repeat(12))).toBe('X'.repeat(12));
  });

  it.each(['', '-T1', 'T1-', 'A--B', 'A B', 'T_1', 'X'.repeat(13), 'टेबल'])('rejects %j', (code) => {
    expect(tableCodeSchema.safeParse(code).success).toBe(false);
  });
});

describe('floor schemas', () => {
  it('accepts a name with an optional order', () => {
    expect(createFloorSchema.parse({ name: ' Terrace ' })).toEqual({ name: 'Terrace' });
    expect(createFloorSchema.parse({ name: 'A', sortOrder: 3 })).toEqual({
      name: 'A',
      sortOrder: 3,
    });
  });

  it('rejects empty, long or unknown input', () => {
    for (const body of [
      {},
      { name: '  ' },
      { name: 'x'.repeat(61) },
      { name: 'A', sortOrder: -1 },
      { name: 'A', sortOrder: 10_001 },
      { name: 'A', sortOrder: 1.5 },
      { name: 'A', branchId: FLOOR_ID },
    ]) {
      expect(createFloorSchema.safeParse(body).success).toBe(false);
    }
  });

  it('an update changes something', () => {
    expect(updateFloorSchema.safeParse({}).success).toBe(false);
    expect(updateFloorSchema.parse({ sortOrder: 2 })).toEqual({ sortOrder: 2 });
  });
});

describe('table schemas', () => {
  it('accepts a floor, code and seats', () => {
    expect(createTableSchema.parse({ floorId: FLOOR_ID, code: 'a-1', seats: 4 })).toEqual({
      floorId: FLOOR_ID,
      code: 'A-1',
      seats: 4,
    });
  });

  it('rejects bad seats, floor ids and unknown fields', () => {
    for (const body of [
      { floorId: FLOOR_ID, code: 'A1', seats: 0 },
      { floorId: FLOOR_ID, code: 'A1', seats: 51 },
      { floorId: FLOOR_ID, code: 'A1', seats: '4' },
      { floorId: 'floor', code: 'A1', seats: 4 },
      { floorId: FLOOR_ID, code: 'A1', seats: 4, tenantId: FLOOR_ID },
    ]) {
      expect(createTableSchema.safeParse(body).success).toBe(false);
    }
  });

  it('an update changes something and may move the table', () => {
    expect(updateTableSchema.safeParse({}).success).toBe(false);
    expect(updateTableSchema.parse({ floorId: FLOOR_ID })).toEqual({ floorId: FLOOR_ID });
  });
});

describe('QR_TOKEN_PATTERN', () => {
  it('matches 32 base64url characters only', () => {
    expect(QR_TOKEN_PATTERN.test('Ab0_-'.padEnd(32, 'x'))).toBe(true);
    expect(QR_TOKEN_PATTERN.test('x'.repeat(31))).toBe(false);
    expect(QR_TOKEN_PATTERN.test('x'.repeat(33))).toBe(false);
    expect(QR_TOKEN_PATTERN.test(`${'x'.repeat(31)}=`)).toBe(false);
  });
});
