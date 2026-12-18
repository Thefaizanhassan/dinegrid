import { z } from 'zod';
import { HEX_COLOUR, contrastRatio, luminance, ratioText } from './colour';
import {
  COLOUR_ROLES,
  FONT_CHOICES,
  HEADLINE_MAX_LENGTH,
  MENU_LAYOUTS,
  TABLE_ACTION_PLACEMENTS,
  TEMPLATE_IDS,
  type GuestDesign,
} from './templates';

export * from './colour';
export * from './templates';

/**
 * Saved designs (D-208): the guest-menu design an owner drafts and publishes, and the QR
 * code and table-stand design. One of each per restaurant.
 */

const colour = z.string().trim().toUpperCase().regex(HEX_COLOUR, 'Use a colour like #B4471F');

export const guestDesignSchema = z.strictObject({
  templateId: z.enum(TEMPLATE_IDS),
  colours: z.partialRecord(z.enum(COLOUR_ROLES), colour),
  headingFont: z.enum(FONT_CHOICES),
  bodyFont: z.enum(FONT_CHOICES),
  layout: z.enum(MENU_LAYOUTS),
  showPhotos: z.boolean(),
  showDescriptions: z.boolean(),
  showPromo: z.boolean(),
  showRestaurantName: z.boolean(),
  headline: z.string().trim().max(HEADLINE_MAX_LENGTH),
  showMarquee: z.boolean(),
  showPlatter: z.boolean(),
  tableActions: z.enum(TABLE_ACTION_PLACEMENTS),
}) satisfies z.ZodType<GuestDesign>;

export const saveGuestDesignDraftSchema = z.strictObject({
  /** The version you edited; 409 if someone else saved since. 0 for the first save. */
  version: z.number().int().min(0),
  design: guestDesignSchema,
});
export type SaveGuestDesignDraftInput = z.infer<typeof saveGuestDesignDraftSchema>;

export const guestDesignVersionSchema = z.strictObject({ version: z.number().int().min(0) });

export type GuestDesignDto = {
  /** What the owner is working on (equals `published` when nothing is unpublished). */
  draft: GuestDesign;
  /** What guests see; null until the first publish (guests then see Classic). */
  published: GuestDesign | null;
  /** True when the draft differs from what guests see. */
  hasChanges: boolean;
  version: number;
  draftUpdatedAt: number | null;
  publishedAt: number | null;
};

/* ------------------------------------------------------------------ QR designs */

export const QR_MODULE_SHAPES = ['square', 'rounded', 'dots'] as const;
export type QrModuleShape = (typeof QR_MODULE_SHAPES)[number];
export const QR_EYE_SHAPES = ['square', 'rounded', 'circle'] as const;
export type QrEyeShape = (typeof QR_EYE_SHAPES)[number];
export const STAND_KINDS = ['tent', 'standee', 'sticker'] as const;
export type StandKind = (typeof STAND_KINDS)[number];

export const STAND_LABELS: Record<StandKind, { label: string; hint: string }> = {
  tent: { label: 'Table tent', hint: 'Folded card, 4 × 6 in, stands on the table' },
  standee: { label: 'Acrylic standee', hint: 'Tall stand, 4 × 7 in' },
  sticker: { label: 'Square sticker', hint: '4 × 4 in, for the table top' },
};

export const STAND_HEADLINE_MAX = 40;
export const STAND_SUBLINE_MAX = 80;

export type QrStyle = {
  /** Dark modules. */
  foreground: string;
  /** Light modules and the quiet zone. */
  background: string;
  /** The three corner squares ("eyes"). */
  eyeColour: string;
  modules: QrModuleShape;
  eyes: QrEyeShape;
  /** The restaurant's logo in the middle; the code then uses the strongest error correction. */
  showLogo: boolean;
};

export type StandStyle = {
  kind: StandKind;
  headline: string;
  subline: string;
  background: string;
  ink: string;
  accent: string;
  showLogo: boolean;
  showName: boolean;
};

export type QrDesign = { qr: QrStyle; stand: StandStyle };

export const DEFAULT_QR_DESIGN: QrDesign = {
  qr: {
    foreground: '#111111',
    background: '#FFFFFF',
    eyeColour: '#111111',
    modules: 'square',
    eyes: 'square',
    showLogo: false,
  },
  stand: {
    kind: 'tent',
    headline: 'Scan to order',
    subline: 'Browse the menu and order from your table.',
    background: '#FFFFFF',
    ink: '#1D1B18',
    accent: '#B4471F',
    showLogo: true,
    showName: true,
  },
};

export const qrStyleSchema = z.strictObject({
  foreground: colour,
  background: colour,
  eyeColour: colour,
  modules: z.enum(QR_MODULE_SHAPES),
  eyes: z.enum(QR_EYE_SHAPES),
  showLogo: z.boolean(),
});

export const standStyleSchema = z.strictObject({
  kind: z.enum(STAND_KINDS),
  headline: z.string().trim().max(STAND_HEADLINE_MAX),
  subline: z.string().trim().max(STAND_SUBLINE_MAX),
  background: colour,
  ink: colour,
  accent: colour,
  showLogo: z.boolean(),
  showName: z.boolean(),
});

/**
 * Minimum contrast between a QR code's dark and light modules. Phone scanners need a clear
 * difference; 4.5:1 leaves room for print, glare and dim restaurant lighting.
 */
export const QR_MIN_CONTRAST = 4.5;

/**
 * Why a QR style would be hard to scan; empty when it is safe. Styling never wins over
 * reading: saving and downloading are refused while any reason remains.
 */
export function qrStyleIssues(style: QrStyle): string[] {
  const issues: string[] = [];
  const ratio = contrastRatio(style.foreground, style.background);
  if (luminance(style.foreground) >= luminance(style.background)) {
    issues.push(
      'The code must be darker than its background; many phones cannot read it inverted.',
    );
  } else if (ratio < QR_MIN_CONTRAST) {
    issues.push(
      `The code and its background are too close (${ratioText(ratio)}); use at least ${QR_MIN_CONTRAST}:1.`,
    );
  }
  if (
    luminance(style.eyeColour) >= luminance(style.background) ||
    contrastRatio(style.eyeColour, style.background) < QR_MIN_CONTRAST
  ) {
    issues.push('The corner squares need the same strong contrast with the background.');
  }
  return issues;
}

export const qrDesignSchema = z
  .strictObject({ qr: qrStyleSchema, stand: standStyleSchema })
  .superRefine((value, ctx) => {
    for (const message of qrStyleIssues(value.qr)) {
      ctx.addIssue({ code: 'custom', path: ['qr', 'foreground'], message });
    }
  });

export const saveQrDesignSchema = z.strictObject({
  version: z.number().int().min(0),
  design: qrDesignSchema,
});
export type SaveQrDesignInput = z.infer<typeof saveQrDesignSchema>;

export type QrDesignDto = {
  design: QrDesign;
  /** 0 until the first save (the design is then the default). */
  version: number;
  updatedAt: number | null;
};

/** A safe QR design from a stored value: unknown or unreadable parts fall back to defaults. */
export function normaliseQrDesign(input: unknown): QrDesign {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const qr = qrStyleSchema.safeParse({ ...DEFAULT_QR_DESIGN.qr, ...(raw.qr as object) });
  const stand = standStyleSchema.safeParse({
    ...DEFAULT_QR_DESIGN.stand,
    ...(raw.stand as object),
  });
  const qrStyle =
    qr.success && qrStyleIssues(qr.data).length === 0 ? qr.data : DEFAULT_QR_DESIGN.qr;
  return { qr: qrStyle, stand: stand.success ? stand.data : DEFAULT_QR_DESIGN.stand };
}
