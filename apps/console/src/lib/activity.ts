import {
  BILLING_PERIODS,
  PAYMENT_METHOD_LABELS,
  ROLE_LABELS,
  type AuditAction,
  type AuditLogDto,
  type PlanDiscounts,
  templateById,
} from '@dinegrid/shared';
import { formatDateTime, formatInr } from './format';
import { discountText } from './plans';

/** Ids an activity page mentions, with the name each stands for now (from the API). */
export type ActivityNames = Record<string, string>;

export type ActivityGroup =
  | 'sign_in'
  | 'restaurant'
  | 'team'
  | 'tables'
  | 'menu'
  | 'orders'
  | 'money'
  | 'kitchen'
  | 'customers';

export type ActivityLine = { label: string; value: string };
export type ActivityChange = { label: string; from: string; to: string };

export type Activity = {
  /** One plain sentence, e.g. "Recorded a cash payment of ₹1,000.00 on bill ZH01/1". */
  title: string;
  group: ActivityGroup;
  /** A failed sign-in or refund, a suspension: shown with a warning tone. */
  warning: boolean;
  details: ActivityLine[];
  changes: ActivityChange[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const GROUP_OF: Record<string, ActivityGroup> = {
  auth: 'sign_in',
  tenant: 'restaurant',
  branch: 'restaurant',
  subscription: 'restaurant',
  plan: 'restaurant',
  member: 'team',
  floor: 'tables',
  table: 'tables',
  dining_session: 'tables',
  menu: 'menu',
  order: 'orders',
  station: 'kitchen',
  billing: 'money',
  bill: 'money',
  payment: 'money',
  payment_gateway: 'money',
  credit_note: 'money',
  refund: 'money',
  customer: 'customers',
  loyalty: 'customers',
  coupon: 'customers',
  feedback: 'customers',
  running_cost: 'money',
  shift: 'team',
};

export const ACTIVITY_GROUPS: [ActivityGroup, string][] = [
  ['orders', 'Orders'],
  ['money', 'Bills and payments'],
  ['menu', 'Menu'],
  ['tables', 'Tables and floors'],
  ['team', 'Team'],
  ['kitchen', 'Kitchen'],
  ['customers', 'Customers and offers'],
  ['restaurant', 'Restaurant and outlets'],
  ['sign_in', 'Sign-ins'],
];

export function groupOf(action: AuditAction): ActivityGroup {
  return GROUP_OF[action.split('.')[0] ?? ''] ?? 'restaurant';
}

const WARNINGS = new Set<AuditAction>([
  'auth.login_failed',
  'refund.failed',
  'tenant.suspended',
  'tenant.cleared',
  'tenant.deleted',
  'branch.deleted',
  'member.disabled',
  'order.rejected',
  'payment.online_unapplied',
]);

/** Words for data keys; anything else is split from camelCase. */
const LABELS: Record<string, string> = {
  tableCode: 'Table',
  totalMinor: 'Total',
  amountMinor: 'Amount',
  dueBeforeMinor: 'Due before',
  discountMinor: 'Discount',
  priceMinor: 'Price',
  invoiceNumber: 'Bill',
  creditNoteNumber: 'Credit note',
  financialYear: 'Financial year',
  serviceChargeRemoved: 'Service charge removed',
  openedTable: 'Opened the table',
  openedAt: 'Opened',
  trialEndsAt: 'Trial ends',
  expiresAt: 'Link works until',
  gstEnabled: 'GST',
  gstRateBps: 'GST rate',
  serviceChargeBps: 'Service charge',
  orderConfirmation: 'Order confirmation',
  addonGroupIds: 'Add-on groups',
  categoryId: 'Category',
  branchId: 'Outlet',
  branchIds: 'Outlets',
  allBranches: 'All outlets',
  waiterMembershipId: 'Waiter',
  fromMembershipId: 'From',
  isDefault: 'Default station',
  byteSize: 'File size',
  contentType: 'File type',
  newAccount: 'New account',
  keyId: 'Key id',
};

/** Keys never worth showing: internal ids with no name, and request plumbing. */
const HIDDEN = new Set([
  'mediaId',
  'assignmentId',
  'fromAssignmentId',
  'invitationId',
  'providerPaymentId',
  'billId',
  'tableId',
]);

export function fieldLabel(key: string) {
  if (LABELS[key]) return LABELS[key];
  const words = key
    .replace(/(Minor|Bps|Ids?)$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const WORDS: Record<string, string> = {
  auto: 'Automatic',
  staff: 'By staff',
  sold_out: 'Sold out',
  available: 'Available',
  hidden: 'Hidden',
  trialing: 'Free trial',
  active: 'Active',
  past_due: 'Payment due',
  cancelled: 'Cancelled',
  suspended: 'Suspended',
  pending_approval: 'Awaiting approval',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
  ...PAYMENT_METHOD_LABELS,
  ...ROLE_LABELS,
  online: 'Online',
};

/** "Monthly 20% off · Yearly ₹500 off" (D-253). */
function discountsText(discounts: PlanDiscounts): string {
  const parts = BILLING_PERIODS.flatMap((period) => {
    const d = discounts[period];
    return d ? [`${WORDS[period]} ${discountText(d)}`] : [];
  });
  return parts.join(' · ') || 'None';
}

/** A data value in words: rupees for paise, dates for times, names for ids. */
export function valueText(key: string, value: unknown, names: ActivityNames): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') {
    if (key.endsWith('Minor')) return formatInr(value);
    if (key.endsWith('Bps')) return `${value / 100}%`;
    if (key.endsWith('At')) return formatDateTime(value);
    if (key === 'byteSize') return value >= 1024 ? `${Math.round(value / 1024)} KB` : `${value} B`;
    return value.toLocaleString('en-IN');
  }
  if (typeof value === 'string') {
    if (UUID.test(value)) return names[value] ?? 'Removed or unknown';
    return WORDS[value] ?? value;
  }
  if (key === 'discounts') return discountsText(value as PlanDiscounts);
  if (Array.isArray(value)) {
    if (value.length === 0) return 'None';
    return value.map((v) => itemText(key, v, names)).join(', ');
  }
  return itemText(key, value, names);
}

function itemText(key: string, value: unknown, names: ActivityNames): string {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const o = value as Record<string, unknown>;
    const name = typeof o.name === 'string' ? o.name : null;
    const price = typeof o.priceMinor === 'number' ? formatInr(o.priceMinor) : null;
    if (name) return price ? `${name} ${price}` : name;
    return Object.entries(o)
      .map(([k, v]) => `${fieldLabel(k)} ${valueText(k, v, names)}`)
      .join(' · ');
  }
  return valueText(key, value, names);
}

type Ctx = {
  d: Record<string, unknown>;
  /** The entry's subject by name: "Table T3", "Paneer Tikka", "Outlet BLR01". */
  s: string;
  money: (key: string) => string;
  name: (key: string) => string;
};

/** Each sentence names its own fields, so the details list leaves those out. */
/** "purchase order #7" */
const purchase = (c: Ctx) => `purchase order #${String(c.d.number ?? '')}`;

type Sentence = { text: (c: Ctx) => string; uses?: string[] };

const at = (c: Ctx) => (c.d.tableCode ? ` at Table ${String(c.d.tableCode)}` : '');
const amount = (c: Ctx, key = 'amountMinor') =>
  typeof c.d[key] === 'number' ? ` of ${c.money(key)}` : '';
const onBill = (c: Ctx) => (c.d.invoiceNumber ? ` on bill ${String(c.d.invoiceNumber)}` : '');
const method = (c: Ctx) =>
  typeof c.d.method === 'string' ? `${(WORDS[c.d.method] ?? c.d.method).toLowerCase()} ` : '';

const SENTENCES: Partial<Record<AuditAction, Sentence>> = {
  'auth.login_succeeded': { text: () => 'Signed in' },
  'auth.login_failed': { text: () => 'Failed sign-in attempt' },
  'auth.password_changed': { text: () => 'Changed their password' },
  'auth.password_reset_link_created': {
    text: (c) => `Made a password reset link for ${String(c.d.email ?? c.s)}`,
    uses: ['email'],
  },
  'auth.password_reset': { text: () => 'Set a new password from a reset link' },
  'auth.password_reset_requested': { text: () => 'Asked for a password reset email' },
  'auth.email_verified': {
    text: (c) => `Verified their email address ${String(c.d.email ?? '')}`.trim(),
    uses: ['email'],
  },
  'auth.email_changed': {
    text: (c) => `Changed their email address to ${String(c.d.email ?? '')}`.trim(),
    uses: ['email'],
  },
  'tenant.registered': { text: (c) => `Registered the restaurant ${c.s}`, uses: ['name'] },
  'tenant.approved': { text: (c) => `Approved the restaurant ${c.s}` },
  'tenant.suspended': { text: (c) => `Suspended the restaurant ${c.s}` },
  'tenant.reactivated': { text: (c) => `Reactivated the restaurant ${c.s}` },
  'tenant.deleted': {
    text: (c) => `Deleted the restaurant ${String(c.d.name ?? c.s)} and all its data`,
    uses: ['name'],
  },
  'tenant.cleared': { text: (c) => `Cleared all data of the restaurant ${c.s}` },
  'tenant.profile_updated': { text: () => 'Updated the restaurant profile' },
  'tenant.branding_image_set': {
    text: (c) => `Uploaded a new ${typeof c.d.kind === 'string' ? c.d.kind : 'image'}`,
    uses: ['kind'],
  },
  'tenant.branding_image_removed': {
    text: (c) => `Removed the ${typeof c.d.kind === 'string' ? c.d.kind : 'image'}`,
    uses: ['kind'],
  },
  'tenant.guest_design_published': {
    text: (c) => {
      const t = typeof c.d.template === 'string' ? templateById(c.d.template) : undefined;
      return `Published the guest menu design${t ? ` (${t.name})` : ''}`;
    },
    uses: ['template'],
  },
  'tenant.qr_design_updated': { text: () => 'Saved the QR code and table stand design' },
  'branch.created': { text: (c) => `Added the outlet ${c.s}`, uses: ['name'] },
  'branch.updated': { text: (c) => `Edited the outlet ${c.s}` },
  'branch.archived': { text: (c) => `Archived the outlet ${c.s}` },
  'branch.restored': { text: (c) => `Restored the outlet ${c.s}` },
  'branch.deleted': {
    text: (c) => `Deleted the outlet ${String(c.d.name ?? c.s)} and all its data`,
    uses: ['name'],
  },
  'branch.settings_updated': { text: (c) => `Changed the settings of ${c.s}` },
  'member.invited': {
    text: (c) =>
      `Invited ${String(c.d.name ?? c.d.email ?? 'someone')} as ${valueText('role', c.d.role, {})}`,
    uses: ['name', 'email', 'role', 'phone'],
  },
  'member.invitation_revoked': {
    text: (c) => `Cancelled the invitation for ${String(c.d.name ?? c.d.email ?? 'someone')}`,
    uses: ['name', 'email'],
  },
  'member.joined': {
    text: (c) => `Joined the team as ${valueText('role', c.d.role, {})}`,
    uses: ['role'],
  },
  'member.updated': { text: (c) => `Changed the access of ${c.s}` },
  'member.disabled': { text: (c) => `Turned off access for ${c.s}` },
  'member.enabled': { text: (c) => `Turned on access for ${c.s}` },
  'subscription.started': {
    text: (c) => `Started the ${String(c.d.plan ?? '')} plan`.replace('  ', ' '),
    uses: ['plan'],
  },
  'subscription.changed': { text: () => 'Changed the subscription' },
  'subscription.price_set': { text: () => "Changed the restaurant's price" },
  'subscription.limit_set': { text: () => "Changed the restaurant's limits" },
  'subscription.upgrade_requested': { text: () => 'Asked for a higher plan' },
  'subscription.upgrade_decided': { text: () => 'Answered a request for a higher plan' },
  'subscription.upgraded': { text: () => 'Moved to a higher plan' },
  'integration.requested': { text: () => 'Asked for an order integration' },
  'integration.decided': { text: () => 'Decided on an order integration' },
  'integration.connected': { text: () => 'Connected an order integration' },
  'integration.secret_rotated': { text: () => 'Made a new integration secret' },
  'integration.disconnected': { text: () => 'Disconnected an order integration' },
  'integration.callback_set': { text: () => 'Set the status report address of an integration' },
  'integration.mapping_set': { text: () => 'Matched a platform dish to the menu' },
  'integration.mapping_removed': { text: () => 'Removed a platform dish match' },
  'integration.provider_set': { text: () => 'Turned an order aggregator on or off' },
  'legal.page_set': { text: () => 'Edited a legal page' },
  'legal.page_reset': { text: () => 'Put a legal page back to its starting text' },
  'legal.details_set': { text: () => 'Updated the company details on the legal pages' },
  'social.links_set': { text: () => 'Changed DineGrid’s social media links' },
  'plan.updated': { text: (c) => `Updated the plan ${c.s}` },
  'floor.created': { text: (c) => `Added the floor ${c.s}`, uses: ['name'] },
  'floor.updated': { text: (c) => `Edited the floor ${c.s}` },
  'floor.archived': { text: (c) => `Archived the floor ${c.s}` },
  'floor.restored': { text: (c) => `Restored the floor ${c.s}` },
  'floor.arranged': { text: (c) => `Arranged the tables of ${c.s}` },
  'table.created': { text: (c) => `Added ${c.s}`, uses: ['code'] },
  'table.updated': { text: (c) => `Edited ${c.s}` },
  'table.archived': { text: (c) => `Archived ${c.s}` },
  'table.restored': { text: (c) => `Restored ${c.s}` },
  'table.qr_regenerated': { text: (c) => `Made a new QR code for ${c.s}` },
  'table.assigned': {
    text: (c) => `Assigned ${c.name('waiterMembershipId')} to ${c.s}`,
    uses: ['waiterMembershipId'],
  },
  'table.handed_over': {
    text: (c) => `Handed ${c.s} over to ${c.name('waiterMembershipId')}`,
    uses: ['waiterMembershipId'],
  },
  'table.unassigned': {
    text: (c) => `Took ${c.name('waiterMembershipId')} off ${c.s}`,
    uses: ['waiterMembershipId'],
  },
  'staff.duty_changed': {
    text: (c) => `Put ${c.s} ${c.d.onDuty ? 'on' : 'off'} duty`,
    uses: ['onDuty'],
  },
  'menu.category_created': { text: (c) => `Added the menu category ${c.s}`, uses: ['name'] },
  'menu.category_updated': { text: (c) => `Edited the menu category ${c.s}` },
  'menu.category_archived': { text: (c) => `Archived the menu category ${c.s}` },
  'menu.category_restored': { text: (c) => `Restored the menu category ${c.s}` },
  'menu.categories_reordered': { text: () => 'Changed the order of the menu categories' },
  'menu.item_created': { text: (c) => `Added the dish ${c.s}`, uses: ['name'] },
  'menu.item_updated': { text: (c) => `Edited the dish ${c.s}` },
  'menu.item_archived': { text: (c) => `Archived the dish ${c.s}` },
  'menu.item_restored': { text: (c) => `Restored the dish ${c.s}` },
  'menu.item_image_set': { text: (c) => `Added a photo of ${c.s}` },
  'menu.item_image_removed': { text: (c) => `Removed the photo of ${c.s}` },
  'menu.item_availability_set': {
    text: (c) =>
      `Marked ${c.s} as ${valueText('to', c.d.to, {}).toLowerCase()}` +
      (c.d.branchId ? ` at ${c.name('branchId')}` : ''),
    uses: ['to', 'branchId'],
  },
  'menu.addon_group_created': { text: (c) => `Added the add-on group ${c.s}`, uses: ['name'] },
  'menu.addon_group_updated': { text: (c) => `Edited the add-on group ${c.s}` },
  'menu.addon_group_archived': { text: (c) => `Archived the add-on group ${c.s}` },
  'menu.addon_group_restored': { text: (c) => `Restored the add-on group ${c.s}` },
  'dining_session.closed': {
    text: (c) => `Closed ${c.d.tableCode ? `Table ${String(c.d.tableCode)}` : 'a table'}`,
    uses: ['tableCode'],
  },
  'order.confirmed': { text: (c) => `Confirmed an order${at(c)}`, uses: ['tableCode'] },
  'order.rejected': { text: (c) => `Turned down an order${at(c)}`, uses: ['tableCode'] },
  'order.taken': {
    text: (c) => `Took an order${at(c)}${amount(c, 'totalMinor').replace(' of', ' for')}`,
    uses: ['tableCode', 'totalMinor'],
  },
  'billing.settings_updated': { text: () => 'Changed GST, service charge or UPI settings' },
  'reviews.settings_updated': { text: () => 'Changed the reviews and feedback section' },
  'feedback.updated': { text: () => 'Followed up guest feedback' },
  'customer.created': { text: () => 'Added a customer' },
  'customer.updated': { text: () => 'Changed a customer’s details' },
  'customer.deleted': { text: () => 'Removed a customer for good' },
  'loyalty.settings_updated': { text: () => 'Changed the loyalty programme' },
  'loyalty.adjusted': {
    text: (c) => {
      const n = Number(c.d.points ?? 0);
      return n < 0 ? `Took ${-n} points off a customer` : `Gave a customer ${n} points`;
    },
    uses: ['points'],
  },
  'coupon.created': { text: (c) => `Added the coupon ${String(c.d.code)}`, uses: ['code'] },
  'coupon.updated': { text: (c) => `Edited the coupon ${String(c.d.code)}`, uses: ['code'] },
  'coupon.archived': { text: (c) => `Archived the coupon ${String(c.d.code)}`, uses: ['code'] },
  'coupon.restored': { text: (c) => `Restored the coupon ${String(c.d.code)}`, uses: ['code'] },
  'running_cost.created': {
    text: (c) => `Added the running cost ${String(c.d.name)}`,
    uses: ['name'],
  },
  'running_cost.updated': {
    text: (c) => `Edited the running cost ${String(c.d.name)}`,
    uses: ['name'],
  },
  'running_cost.deleted': {
    text: (c) => `Removed the running cost ${String(c.d.name)}`,
    uses: ['name'],
  },
  'shift.added': { text: (c) => `Added a shift for ${c.s}` },
  'shift.corrected': { text: (c) => `Corrected a shift of ${c.s}` },
  'inventory.ingredient_created': {
    text: (c) => `Added the ingredient ${c.s}`,
    uses: ['name'],
  },
  'inventory.ingredient_updated': { text: () => 'Edited an ingredient' },
  'inventory.ingredient_archived': {
    text: (c) => `Archived the ingredient ${c.s}`,
    uses: ['name'],
  },
  'inventory.ingredient_restored': {
    text: (c) => `Restored the ingredient ${c.s}`,
    uses: ['name'],
  },
  'inventory.opening_set': { text: () => 'Set the opening stock of an ingredient' },
  'inventory.reorder_level_set': { text: () => 'Changed the reorder level of an ingredient' },
  'inventory.counted': {
    text: (c) => {
      const n = Number(c.d.ingredients ?? 0);
      return `Counted the stock of ${n} ${n === 1 ? 'ingredient' : 'ingredients'}`;
    },
    uses: ['ingredients'],
  },
  'inventory.wasted': { text: () => 'Recorded wasted stock' },
  'inventory.adjusted': { text: () => 'Adjusted the stock of an ingredient' },
  'supplier.created': { text: (c) => `Added the supplier ${c.s}`, uses: ['name'] },
  'supplier.updated': { text: (c) => `Edited the supplier ${c.s}`, uses: ['name'] },
  'supplier.archived': { text: (c) => `Archived the supplier ${c.s}`, uses: ['name'] },
  'supplier.restored': { text: (c) => `Restored the supplier ${c.s}`, uses: ['name'] },
  'purchase_order.created': { text: () => 'Started a purchase order' },
  'purchase_order.updated': { text: (c) => `Edited ${purchase(c)}`, uses: ['number'] },
  'purchase_order.sent': { text: (c) => `Marked ${purchase(c)} as sent`, uses: ['number'] },
  'purchase_order.received': {
    text: (c) => `Received a delivery${amount(c, 'amountMinor')} for ${purchase(c)}`,
    uses: ['number', 'amountMinor'],
  },
  'purchase_order.cancelled': { text: (c) => `Cancelled ${purchase(c)}`, uses: ['number'] },
  'purchase_order.closed': {
    text: (c) => `Closed ${purchase(c)} with some of it not delivered`,
    uses: ['number'],
  },
  'bill.issued': {
    text: (c) =>
      `Issued bill ${String(c.d.invoiceNumber ?? '')}${amount(c, 'totalMinor').replace(' of', ' for')}${at(c)}`,
    uses: ['invoiceNumber', 'totalMinor', 'tableCode'],
  },
  'payment.recorded': {
    text: (c) => `Recorded a ${method(c)}payment${amount(c)}${onBill(c)}`,
    uses: ['method', 'amountMinor', 'invoiceNumber'],
  },
  'payment_gateway.updated': { text: () => 'Saved the online payment keys' },
  'payment_gateway.removed': { text: () => 'Removed the online payment keys' },
  'payment.online_received': {
    text: (c) => `Received an online payment${amount(c)}${onBill(c)}`,
    uses: ['amountMinor', 'invoiceNumber'],
  },
  'payment.online_unapplied': {
    text: (c) =>
      `An online payment${amount(c)} arrived after bill ${String(c.d.invoiceNumber ?? '')} was settled`,
    uses: ['amountMinor', 'invoiceNumber'],
  },
  'credit_note.issued': {
    text: (c) => `Issued credit note ${String(c.d.creditNoteNumber ?? '')}${amount(c)}${onBill(c)}`,
    uses: ['creditNoteNumber', 'amountMinor', 'invoiceNumber'],
  },
  'refund.recorded': {
    text: (c) =>
      `Refunded${amount(c).replace(' of', '')} by ${method(c).trim() || 'the same method'}${onBill(c)}`,
    uses: ['amountMinor', 'method', 'invoiceNumber'],
  },
  'refund.failed': {
    text: (c) => `An online refund${amount(c)} failed${onBill(c)}`,
    uses: ['amountMinor', 'invoiceNumber'],
  },
  'station.created': { text: (c) => `Added the kitchen station ${c.s}`, uses: ['name'] },
  'station.updated': { text: (c) => `Edited the kitchen station ${c.s}` },
  'station.archived': { text: (c) => `Archived the kitchen station ${c.s}` },
  'station.routes_updated': { text: () => 'Changed which station makes each dish' },
};

function subjectOf(entry: AuditLogDto, names: ActivityNames) {
  const d = entry.data;
  const named = names[entry.entityId];
  if (named) return named;
  if (entry.entityType === 'table' && typeof d.code === 'string') return `Table ${d.code}`;
  for (const key of ['name', 'code', 'invoiceNumber', 'email']) {
    if (typeof d[key] === 'string') return d[key];
  }
  return `this ${entry.entityType.replace(/_/g, ' ')}`;
}

/** An audit entry as a sentence, its facts and its changes, ready to read. */
export function describeActivity(entry: AuditLogDto, names: ActivityNames): Activity {
  const d = entry.data;
  const ctx: Ctx = {
    d,
    s: subjectOf(entry, names),
    money: (key) => (typeof d[key] === 'number' ? formatInr(d[key]) : '—'),
    name: (key) =>
      typeof d[key] === 'string' ? (names[d[key]] ?? 'a team member') : 'a team member',
  };
  const sentence = SENTENCES[entry.action];
  const title = sentence ? sentence.text(ctx) : fieldLabel(entry.action.replace('.', '_'));
  const used = new Set(sentence?.uses ?? []);

  const changes: ActivityChange[] = [];
  const raw = d.changes;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [key, change] of Object.entries(raw as Record<string, unknown>)) {
      const c = (change ?? {}) as { from?: unknown; to?: unknown };
      changes.push({
        label: fieldLabel(key),
        from: valueText(key, c.from, names),
        to: valueText(key, c.to, names),
      });
    }
  }
  // An availability change reads as a change too.
  if (entry.action !== 'menu.item_availability_set' && 'from' in d && 'to' in d && !raw) {
    changes.push({
      label: 'Status',
      from: valueText('from', d.from, names),
      to: valueText('to', d.to, names),
    });
    used.add('from').add('to');
  }

  const details: ActivityLine[] = [];
  for (const [key, value] of Object.entries(d)) {
    if (key === 'changes' || used.has(key) || HIDDEN.has(key)) continue;
    if (entry.action === 'menu.item_availability_set' && key === 'from') {
      details.push({ label: 'Was', value: valueText(key, value, names) });
      continue;
    }
    // An id with no name left (deleted, or another restaurant's) says nothing useful.
    if (typeof value === 'string' && UUID.test(value) && !names[value]) continue;
    // Nothing was entered, or the table was open already: nothing to say.
    if (value === null || value === '' || (key === 'openedTable' && value === false)) continue;
    details.push({ label: fieldLabel(key), value: valueText(key, value, names) });
  }
  return {
    title,
    group: groupOf(entry.action),
    warning: WARNINGS.has(entry.action),
    details,
    changes,
  };
}

/** "Today", "Yesterday" or "Mon, 14 Dec 2026", by the India day. */
export function dayLabel(ms: number, now: number) {
  const IST = 19_800_000;
  const DAY = 86_400_000;
  const day = Math.floor((ms + IST) / DAY);
  const today = Math.floor((now + IST) / DAY);
  if (day === today) return 'Today';
  if (day === today - 1) return 'Yesterday';
  return new Date(ms).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

export function timeText(ms: number) {
  return new Date(ms).toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

/**
 * Where to read the order behind an activity entry, or null when the entry is not about an
 * order. Restaurant staff read it with their own permissions; the Super Admin through the
 * platform API.
 */
export function orderPathOf(entry: AuditLogDto, platform: boolean): string | null {
  if (entry.entityType !== 'order' || !entry.entityId) return null;
  if (!platform) return `/tenant/orders/${entry.entityId}`;
  return entry.tenantId ? `/platform/tenants/${entry.tenantId}/orders/${entry.entityId}` : null;
}

/** "2 × Paneer Tikka (Half) + Extra cheese, Mint dip". */
export function orderLineText(line: {
  quantity: number;
  itemName: string;
  variantName: string;
  addons: readonly { name: string }[];
}): string {
  const variant =
    line.variantName && line.variantName !== 'Regular' ? ` (${line.variantName})` : '';
  const addons = line.addons.length > 0 ? ` + ${line.addons.map((a) => a.name).join(', ')}` : '';
  return `${line.quantity} × ${line.itemName}${variant}${addons}`;
}
