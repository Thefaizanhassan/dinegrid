import { describe, expect, it } from 'vitest';
import { updateBranchSettingsSchema } from './branches';
import {
  kindsForRole,
  markNotificationsReadSchema,
  notificationPrefsSchema,
  notificationText,
  rolesNotified,
  type StaffNotificationDto,
} from './staff';

const base: StaffNotificationDto = {
  id: '0190a000-0000-7000-8000-000000000000',
  kind: 'order.new',
  branchId: 'b',
  entity: { type: 'order', id: 'o' },
  tableCode: 'T4',
  orderNumber: 12,
  requestKind: null,
  createdAt: 0,
  readAt: null,
};

describe('staff notifications', () => {
  it('reach roles that handle them', () => {
    expect(rolesNotified('table.unstaffed')).toEqual([
      'owner',
      'restaurant_manager',
      'branch_manager',
      'counter',
    ]);
    // Floor staff hear dishes are ready; the kitchen that made them does not.
    expect(rolesNotified('order.ready')).not.toContain('kitchen_manager');
    expect(rolesNotified('order.ready')).toContain('waiter');
    expect(kindsForRole('kitchen_staff')).toEqual([]);
    expect(kindsForRole('waiter')).not.toContain('table.unstaffed');
  });

  it('read the same on every screen', () => {
    expect(notificationText(base).title).toBe('New order · Table T4');
    expect(notificationText({ ...base, tableCode: null, orderNumber: null }).body).toBe(
      'An order was placed from a phone.',
    );
    expect(
      notificationText({ ...base, kind: 'assistance.requested', requestKind: 'bill' }).title,
    ).toBe('Bill requested · Table T4');
    expect(notificationText({ ...base, kind: 'table.assigned' }).title).toBe('Table T4 is yours');
  });

  it('validate read and preference input', () => {
    expect(markNotificationsReadSchema.safeParse({ all: true }).success).toBe(true);
    expect(markNotificationsReadSchema.safeParse({ ids: [] }).success).toBe(false);
    expect(markNotificationsReadSchema.safeParse({ all: true, ids: [base.id] }).success).toBe(
      false,
    );
    expect(
      notificationPrefsSchema.parse({ muted: ['order.ready', 'order.new', 'order.new'] }),
    ).toEqual({ muted: ['order.new', 'order.ready'] });
    expect(notificationPrefsSchema.safeParse({ muted: ['nope'] }).success).toBe(false);
  });

  it('outlet settings change any subset, at least one', () => {
    expect(updateBranchSettingsSchema.safeParse({}).success).toBe(false);
    expect(updateBranchSettingsSchema.parse({ staffAlerts: 'everyone' })).toEqual({
      staffAlerts: 'everyone',
    });
    expect(updateBranchSettingsSchema.safeParse({ staffAlerts: 'some' }).success).toBe(false);
  });
});
