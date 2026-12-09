import { z } from 'zod';
import { emailSchema, phoneE164Schema } from './auth';
import { restaurantNameSchema } from './registration';

/**
 * Restaurant profile and branding (Task 1.11). One row per restaurant; `version` guards
 * against two people overwriting each other's edits.
 */

export const FONT_FAMILIES = ['system', 'serif', 'rounded', 'mono'] as const;
export type FontFamily = (typeof FONT_FAMILIES)[number];

/** CSS font stacks for each choice: system fonts only, nothing downloaded. */
export const FONT_STACKS: Record<FontFamily, string> = {
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  rounded: 'ui-rounded, "SF Pro Rounded", "Nunito", system-ui, sans-serif',
  mono: 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace',
};

export const THEME_MODES = ['light', 'dark', 'system'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

export const DEFAULT_BRANDING = {
  primaryColor: '#B4471F',
  accentColor: '#1F6F5C',
  fontFamily: 'system' as FontFamily,
  themeMode: 'system' as ThemeMode,
};

export const HEX_COLOR = /^#[0-9A-F]{6}$/;
const colorSchema = z.string().trim().toUpperCase().regex(HEX_COLOR, 'Use a colour like #B4471F');

/** http(s) only: a profile link must never be `javascript:` or similar. */
export const WEBSITE_URL = /^https?:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?(\/[^\s<>"]*)?$/i;
const websiteSchema = z
  .string()
  .trim()
  .max(200)
  .regex(WEBSITE_URL, 'Use a full web address, e.g. https://example.com');

const optionalText = (max: number) => z.string().trim().max(max).nullable();

export const updateProfileSchema = z
  .strictObject({
    /** The version you edited; 409 if someone else saved since. */
    version: z.number().int().min(0),
    name: restaurantNameSchema,
    legalName: optionalText(200),
    contactEmail: emailSchema.nullable(),
    contactPhone: phoneE164Schema.nullable(),
    description: optionalText(500),
    websiteUrl: websiteSchema.nullable(),
    primaryColor: colorSchema,
    accentColor: colorSchema,
    fontFamily: z.enum(FONT_FAMILIES),
    themeMode: z.enum(THEME_MODES),
    promoMessage: optionalText(140),
  })
  .partial()
  .required({ version: true })
  .refine((v) => Object.keys(v).length > 1, 'Change at least one field');
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

/**
 * Uploaded images: purpose, accepted types and limits. No SVG (it can carry scripts).
 * `menu_item` photos were added in Task 2.4.
 */
export const MEDIA_PURPOSES = ['logo', 'banner', 'menu_item'] as const;
export type MediaPurpose = (typeof MEDIA_PURPOSES)[number];
/** The restaurant's own images, one of each, set on the profile. */
export const BRANDING_PURPOSES = ['logo', 'banner'] as const;
export type BrandingPurpose = (typeof BRANDING_PURPOSES)[number];

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

export const MEDIA_RULES: Record<
  MediaPurpose,
  { maxBytes: number; minWidth: number; minHeight: number; maxWidth: number; maxHeight: number }
> = {
  logo: { maxBytes: 1024 * 1024, minWidth: 64, minHeight: 64, maxWidth: 4096, maxHeight: 4096 },
  banner: {
    maxBytes: 3 * 1024 * 1024,
    minWidth: 600,
    minHeight: 150,
    maxWidth: 6000,
    maxHeight: 6000,
  },
  menu_item: {
    maxBytes: 2 * 1024 * 1024,
    minWidth: 200,
    minHeight: 200,
    maxWidth: 6000,
    maxHeight: 6000,
  },
};

/** How each purpose is named in messages. */
export const MEDIA_LABELS: Record<MediaPurpose, string> = {
  logo: 'logo',
  banner: 'banner',
  menu_item: 'item photo',
};

export type MediaDto = {
  id: string;
  url: string;
  contentType: ImageType;
  byteSize: number;
  width: number;
  height: number;
};

export type ProfileDto = {
  name: string;
  slug: string;
  legalName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  description: string | null;
  websiteUrl: string | null;
  primaryColor: string;
  accentColor: string;
  fontFamily: FontFamily;
  themeMode: ThemeMode;
  promoMessage: string | null;
  logo: MediaDto | null;
  banner: MediaDto | null;
  version: number;
  updatedAt: number | null;
};
