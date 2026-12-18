import { describe, expect, it } from 'vitest';
import {
  assignTableSchema,
  bulkHandoverSchema,
  HANDOVER_MAX_TABLES,
  TABLE_SERVER_ROLES,
  unassignTableSchema,
} from './assignments';

const A = '01a25819-9000-7000-8000-000000000001';
const B = '01a25819-9000-7000-8000-000000000002';

describe('TABLE_SERVER_ROLES', () => {
  it('are the roles that can hand over their own tables', () => {
    expect([...TABLE_SERVER_ROLES].sort()).toEqual(['owner', 'restaurant_manager', 'waiter']);
  });
});

describe('assignTableSchema', () => {
  it('trims the note and turns an empty one into null', () => {
    expect(assignTableSchema.parse({ waiterMembershipId: A, note: '  Window seat ' })).toEqual({
      waiterMembershipId: A,
      note: 'Window seat',
    });
    expect(assignTableSchema.parse({ waiterMembershipId: A, note: '   ' }).note).toBeNull();
  });

  it('accepts null as "the table had no waiter"', () => {
    expect(assignTableSchema.parse({ waiterMembershipId: A, currentAssignmentId: null })).toEqual({
      waiterMembershipId: A,
      currentAssignmentId: null,
    });
  });

  it('rejects bad ids, long notes and unknown fields', () => {
    for (const body of [
      {},
      { waiterMembershipId: 'x' },
      { waiterMembershipId: A, note: 'x'.repeat(201) },
      { waiterMembershipId: A, currentAssignmentId: 'x' },
      { waiterMembershipId: A, tenantId: B },
    ]) {
      expect(assignTableSchema.safeParse(body).success).toBe(false);
    }
  });
});

describe('unassignTableSchema', () => {
  it('takes an optional expected assignment', () => {
    expect(unassignTableSchema.parse({})).toEqual({});
    expect(unassignTableSchema.safeParse({ currentAssignmentId: 'x' }).success).toBe(false);
  });
});

describe('bulkHandoverSchema', () => {
  it('needs a different waiter and distinct tables, at most the maximum', () => {
    expect(bulkHandoverSchema.parse({ toMembershipId: A })).toEqual({ toMembershipId: A });
    expect(bulkHandoverSchema.safeParse({ toMembershipId: A, fromMembershipId: A }).success).toBe(
      false,
    );
    expect(bulkHandoverSchema.safeParse({ toMembershipId: A, tableIds: [B, B] }).success).toBe(
      false,
    );
    expect(bulkHandoverSchema.safeParse({ toMembershipId: A, tableIds: [] }).success).toBe(false);
    const many = Array.from(
      { length: HANDOVER_MAX_TABLES + 1 },
      (_, i) => `01a25819-9000-7000-8000-${String(i).padStart(12, '0')}`,
    );
    expect(bulkHandoverSchema.safeParse({ toMembershipId: A, tableIds: many }).success).toBe(false);
    expect(
      bulkHandoverSchema.safeParse({ toMembershipId: A, tableIds: many.slice(1) }).success,
    ).toBe(true);
  });
});
