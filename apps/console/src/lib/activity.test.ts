import type { AuditLogDto } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { dayLabel, describeActivity, fieldLabel, orderLineText, orderPathOf } from './activity';

const ID = '0190d7a4-0000-7000-8000-000000000001';
const WAITER = '0190d7a4-0000-7000-8000-000000000002';
const GROUP = '0190d7a4-0000-7000-8000-000000000003';

function entry(
  action: AuditLogDto['action'],
  data: Record<string, unknown>,
  entityType: AuditLogDto['entityType'] = 'table',
): AuditLogDto {
  return {
    id: 'e',
    tenantId: 't',
    actorUserId: 'u',
    actorName: 'Asha Rao',
    actorEmail: null,
    action,
    entityType,
    entityId: ID,
    data,
    ip: null,
    requestId: null,
    createdAt: 0,
  };
}

describe('describeActivity', () => {
  it('writes an order as a sentence in rupees', () => {
    const a = describeActivity(
      entry('order.taken', { tableCode: 'T3', totalMinor: 44000, openedTable: true }, 'order'),
      {},
    );
    expect(a.title).toBe('Took an order at Table T3 for ₹440.00');
    expect(a.group).toBe('orders');
    expect(a.details).toEqual([{ label: 'Opened the table', value: 'Yes' }]);
  });

  it('names people and tables instead of ids', () => {
    const a = describeActivity(
      entry('table.unassigned', { assignmentId: 'x', waiterMembershipId: WAITER }),
      { [ID]: 'Table T1', [WAITER]: 'Ravi' },
    );
    expect(a.title).toBe('Took Ravi off Table T1');
    expect(a.details).toEqual([]);
  });

  it('writes customers, points, coupons and feedback as sentences in their own group', () => {
    const took = describeActivity(
      entry('loyalty.adjusted', { points: -20, reason: 'Typo' }, 'customer'),
      {},
    );
    expect(took.title).toBe('Took 20 points off a customer');
    expect(took.group).toBe('customers');
    expect(took.details).toEqual([{ label: 'Reason', value: 'Typo' }]);
    const coupon = describeActivity(entry('coupon.created', { code: 'DIWALI25' }, 'coupon'), {});
    expect(coupon.title).toBe('Added the coupon DIWALI25');
    expect(describeActivity(entry('feedback.updated', {}, 'feedback'), {}).group).toBe('customers');
  });

  it('shows changes as from → to in words', () => {
    const settings = describeActivity(
      entry(
        'branch.settings_updated',
        { changes: { orderConfirmation: { from: 'auto', to: 'staff' } } },
        'branch',
      ),
      { [ID]: 'Indiranagar' },
    );
    expect(settings.title).toBe('Changed the settings of Indiranagar');
    expect(settings.changes).toEqual([
      { label: 'Order confirmation', from: 'Automatic', to: 'By staff' },
    ]);

    const gst = describeActivity(
      entry(
        'billing.settings_updated',
        { changes: { gstEnabled: { from: true, to: false }, gstRateBps: { from: 500, to: 0 } } },
        'branch',
      ),
      {},
    );
    expect(gst.changes).toEqual([
      { label: 'GST', from: 'Yes', to: 'No' },
      { label: 'GST rate', from: '5%', to: '0%' },
    ]);

    const item = describeActivity(
      entry(
        'menu.item_updated',
        { changes: { addonGroupIds: { from: [], to: [GROUP] } } },
        'menu_item',
      ),
      { [ID]: 'Paneer Tikka', [GROUP]: 'Raita' },
    );
    expect(item.changes).toEqual([{ label: 'Add-on groups', from: 'None', to: 'Raita' }]);
  });

  it('reads payments, variants and availability plainly', () => {
    const pay = describeActivity(
      entry(
        'payment.recorded',
        {
          billId: ID,
          invoiceNumber: 'ZH01/1',
          method: 'cash',
          amountMinor: 100000,
          dueBeforeMinor: 100000,
        },
        'payment',
      ),
      {},
    );
    expect(pay.title).toBe('Recorded a cash payment of ₹1,000.00 on bill ZH01/1');
    expect(pay.group).toBe('money');
    expect(pay.details).toEqual([{ label: 'Due before', value: '₹1,000.00' }]);

    const dish = describeActivity(
      entry(
        'menu.item_created',
        { name: 'Dal', categoryId: GROUP, variants: [{ name: 'Regular', priceMinor: 16000 }] },
        'menu_item',
      ),
      { [GROUP]: 'Mains' },
    );
    expect(dish.title).toBe('Added the dish Dal');
    expect(dish.details).toEqual([
      { label: 'Category', value: 'Mains' },
      { label: 'Variants', value: 'Regular ₹160.00' },
    ]);

    const sold = describeActivity(
      entry(
        'menu.item_availability_set',
        { branchId: WAITER, from: 'sold_out', to: 'available' },
        'menu_item',
      ),
      { [ID]: 'Dal', [WAITER]: 'Indiranagar' },
    );
    expect(sold.title).toBe('Marked Dal as available at Indiranagar');
  });

  it('describes reset links without the link', () => {
    const a = describeActivity(
      entry('auth.password_reset_link_created', { email: 'a@b.test', expiresAt: 0 }, 'user'),
      {},
    );
    expect(a.title).toBe('Made a password reset link for a@b.test');
    expect(a.details.map((d) => d.label)).toEqual(['Link works until']);
  });

  it('flags failures', () => {
    expect(
      describeActivity(entry('refund.failed', { amountMinor: 500 }, 'refund'), {}).warning,
    ).toBe(true);
  });
});

describe('labels', () => {
  it('splits keys into words', () => {
    expect(fieldLabel('dueBeforeMinor')).toBe('Due before');
    expect(fieldLabel('someNewThing')).toBe('Some new thing');
  });

  it('names days by the India calendar', () => {
    const now = Date.UTC(2026, 11, 15, 6, 0);
    expect(dayLabel(now - 3_600_000, now)).toBe('Today');
    expect(dayLabel(now - 86_400_000, now)).toBe('Yesterday');
  });
});

describe('order details in the activity log', () => {
  it('reads the order behind order entries only, through the right API', () => {
    const taken = entry('order.taken', { tableCode: 'T1' }, 'order');
    expect(orderPathOf(taken, false)).toBe(`/tenant/orders/${ID}`);
    expect(orderPathOf(taken, true)).toBe(`/platform/tenants/t/orders/${ID}`);
    expect(orderPathOf(entry('table.created', {}), false)).toBeNull();
  });

  it('writes each dish with its option, quantity and add-ons', () => {
    expect(
      orderLineText({
        quantity: 2,
        itemName: 'Paneer Tikka',
        variantName: 'Half',
        addons: [{ name: 'Extra cheese' }, { name: 'Mint dip' }],
      }),
    ).toBe('2 × Paneer Tikka (Half) + Extra cheese, Mint dip');
    expect(
      orderLineText({ quantity: 1, itemName: 'Lassi', variantName: 'Regular', addons: [] }),
    ).toBe('1 × Lassi');
  });
});
