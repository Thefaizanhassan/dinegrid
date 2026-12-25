import { z } from 'zod';
import type { FontFamily, ThemeMode } from './profile';
import type { GuestDesign } from './templates';

/**
 * Floors (areas such as "Ground floor", "Terrace") and dining tables of an outlet, with the
 * QR code printed on each table (Task 2.1). Archived, never deleted: orders refer to them.
 */

export const FLOOR_STATUSES = ['active', 'archived'] as const;
export type FloorStatus = (typeof FLOOR_STATUSES)[number];
export const TABLE_STATUSES = ['active', 'archived'] as const;
export type TableStatus = (typeof TABLE_STATUSES)[number];

/** Table label as printed, e.g. T1, A-12, PATIO-3. Unique within the outlet. */
export const TABLE_CODE_PATTERN = /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/;
export const TABLE_CODE_MAX_LENGTH = 12;
export const TABLE_SEATS_MAX = 50;
export const FLOOR_NAME_MAX_LENGTH = 60;
export const SORT_ORDER_MAX = 10_000;

/** QR tokens: 24 random bytes, base64url (32 characters, 192 bits). */
export const QR_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;
/** Path of the guest page a QR code opens: `<guest base URL>/t/<token>`. */
export const QR_PATH_PREFIX = '/t/';

const floorName = z
  .string()
  .trim()
  .min(1, 'Floor name is required')
  .max(FLOOR_NAME_MAX_LENGTH, `Floor name must be at most ${FLOOR_NAME_MAX_LENGTH} characters`);
const sortOrder = z.number().int().min(0).max(SORT_ORDER_MAX);

export const tableCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(1, 'Table code is required')
  .max(TABLE_CODE_MAX_LENGTH, `Table code must be at most ${TABLE_CODE_MAX_LENGTH} characters`)
  .regex(TABLE_CODE_PATTERN, 'Use letters, digits and single hyphens, e.g. T1 or A-12');

const seats = z
  .number('Enter the number of seats')
  .int('Enter a whole number')
  .min(1, 'At least 1 seat')
  .max(TABLE_SEATS_MAX, `At most ${TABLE_SEATS_MAX} seats`);

export const createFloorSchema = z.strictObject({
  name: floorName,
  sortOrder: sortOrder.optional(),
});
export type CreateFloorInput = z.infer<typeof createFloorSchema>;

export const updateFloorSchema = z
  .strictObject({ name: floorName, sortOrder })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateFloorInput = z.infer<typeof updateFloorSchema>;

export const createTableSchema = z.strictObject({
  floorId: z.uuid('Choose a floor'),
  code: tableCodeSchema,
  seats,
  sortOrder: sortOrder.optional(),
});
export type CreateTableInput = z.infer<typeof createTableSchema>;

/** Moving a table to another floor of the same outlet is allowed. */
export const updateTableSchema = z
  .strictObject({ floorId: z.uuid('Choose a floor'), code: tableCodeSchema, seats, sortOrder })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateTableInput = z.infer<typeof updateTableSchema>;

/** Positions on a floor plan run from 0 to this on both axes, whatever the screen's size. */
export const FLOOR_POSITION_MAX = 1_000;
export const FLOOR_LAYOUT_MAX_TABLES = 500;

const position = z.number().int().min(0).max(FLOOR_POSITION_MAX);

/** Where the tables of one floor stand (D-229). Tables left out keep their place. */
export const floorLayoutSchema = z.strictObject({
  tables: z
    .array(z.strictObject({ id: z.uuid(), x: position, y: position }))
    .min(1, 'Nothing to save')
    .max(FLOOR_LAYOUT_MAX_TABLES)
    .refine(
      (list) => new Set(list.map((t) => t.id)).size === list.length,
      'A table is listed twice',
    ),
});
export type FloorLayoutInput = z.infer<typeof floorLayoutSchema>;

export type QrCodeDto = {
  id: string;
  token: string;
  /** The address printed in the QR code. */
  url: string;
  createdAt: number;
};

export type TableDto = {
  id: string;
  branchId: string;
  floorId: string;
  code: string;
  seats: number;
  sortOrder: number;
  status: TableStatus;
  /** The current QR code; null while the table is archived. */
  qr: QrCodeDto | null;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
};

export type FloorDto = {
  id: string;
  branchId: string;
  name: string;
  sortOrder: number;
  status: FloorStatus;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
};

/** What a guest's phone learns from a QR code: enough to show the restaurant and table. */
export type PublicTableDto = {
  restaurant: {
    name: string;
    slug: string;
    logoUrl: string | null;
    bannerUrl: string | null;
    primaryColor: string;
    accentColor: string;
    fontFamily: FontFamily;
    themeMode: ThemeMode;
    promoMessage: string | null;
    /** The published guest-menu design (D-208); null shows Classic. */
    design: GuestDesign | null;
  };
  /** `needsLocation`: this outlet checks where the phone is before joining or ordering. */
  branch: { id: string; name: string; needsLocation: boolean };
  table: { id: string; code: string; floorName: string };
};
