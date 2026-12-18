import { FONT_FAMILIES, FONT_STACKS, type FontFamily } from './branding';
import { contrastRatio, isHexColour, mix } from './colour';

/**
 * Guest-menu templates (D-208). A template changes how the guest menu looks, never the
 * menu, prices, availability, basket or ordering rules. This file is the single list the
 * console gallery, the API and the guest app read; adding a template is one entry here
 * and one layout in `apps/guest/src/templates/`.
 *
 * Kept free of validation code (zod) so the guest app can use it; the API's schemas are
 * in `designs.ts`.
 */

/** Templates built so far, in gallery order. Classic is the default system template. */
export const TEMPLATE_IDS = ['classic', 'neon-chaat', 'thali-royale', 'ticket-counter'] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];
export const DEFAULT_TEMPLATE: TemplateId = 'classic';

/** The colours an owner can change, by what they colour on the guest's screen. */
export const COLOUR_ROLES = [
  'background',
  'surface',
  'text',
  'muted',
  'primary',
  'onPrimary',
  'accent',
] as const;
export type ColourRole = (typeof COLOUR_ROLES)[number];
export type Palette = Record<ColourRole, string>;

export const COLOUR_ROLE_LABELS: Record<ColourRole, { label: string; hint: string }> = {
  background: { label: 'Background', hint: 'Behind everything' },
  surface: { label: 'Cards', hint: 'Panels, dish cards, the basket' },
  text: { label: 'Text', hint: 'Dish names and body text' },
  muted: { label: 'Muted text', hint: 'Descriptions and notes' },
  primary: { label: 'Primary', hint: 'Buttons and highlights' },
  onPrimary: { label: 'Button text', hint: 'Text on primary buttons' },
  accent: { label: 'Accent', hint: 'Headings and second highlight' },
};

/** Fonts that come with a template (self-hosted by the guest app, loaded only when used). */
export const TEMPLATE_FONT_STACKS = {
  syne: '"Syne", "Arial Black", system-ui, sans-serif',
  poppins: '"Poppins", system-ui, -apple-system, "Segoe UI", sans-serif',
  playfair: '"Playfair Display", Georgia, "Times New Roman", serif',
  jakarta: '"Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", sans-serif',
  'space-mono': '"Space Mono", ui-monospace, "SFMono-Regular", Menlo, monospace',
  'plex-mono': '"IBM Plex Mono", ui-monospace, "SFMono-Regular", Menlo, monospace',
} as const;
export type TemplateFont = keyof typeof TEMPLATE_FONT_STACKS;

/** What the owner picks for headings and body text: the template's own font, or a system one. */
export const FONT_CHOICES = ['template', ...FONT_FAMILIES] as const;
export type FontChoice = (typeof FONT_CHOICES)[number];

/** Settings a template may offer in the studio; each template lists the ones it supports. */
export const TEMPLATE_OPTIONS = [
  'layout',
  'photos',
  'descriptions',
  'promo',
  'restaurantName',
  'headline',
  'marquee',
  'platter',
] as const;
export type TemplateOption = (typeof TEMPLATE_OPTIONS)[number];

export const MENU_LAYOUTS = ['list', 'grid'] as const;

/**
 * Where guests find Call a waiter, Ask for the bill and Leave the table (D-214). Every
 * template offers all three; the actions and their rules are the same wherever they sit.
 */
export const TABLE_ACTION_PLACEMENTS = ['tab-bar', 'floating', 'header'] as const;
export type TableActionPlacement = (typeof TABLE_ACTION_PLACEMENTS)[number];
export const TABLE_ACTION_PLACEMENT_LABELS: Record<
  TableActionPlacement,
  { label: string; hint: string }
> = {
  'tab-bar': { label: 'In the bottom bar', hint: 'A Waiter button in the middle of the tab bar' },
  floating: { label: 'Floating button', hint: 'A round button above the bottom bar' },
  header: { label: 'In the top bar', hint: 'A bell next to the account button' },
};
export type MenuLayout = (typeof MENU_LAYOUTS)[number];

export const HEADLINE_MAX_LENGTH = 40;

/** Colour pairs a template shows as text on a ground, with the contrast each must reach. */
export type ContrastPair = {
  fg: ColourRole;
  bg: ColourRole;
  min: number;
  /** Where the pair shows, for the studio's message. */
  where: string;
};

const BASE_PAIRS: ContrastPair[] = [
  { fg: 'text', bg: 'background', min: 4.5, where: 'Text on the background' },
  { fg: 'text', bg: 'surface', min: 4.5, where: 'Text on cards' },
  { fg: 'muted', bg: 'surface', min: 4.5, where: 'Muted text on cards' },
  { fg: 'onPrimary', bg: 'primary', min: 4.5, where: 'Button text on buttons' },
];

export type TemplateDefinition = {
  id: TemplateId;
  name: string;
  /** `auto`: follows the restaurant's light, dark or system setting (Classic only). */
  scheme: 'light' | 'dark' | 'auto';
  /** Short style word shown on the gallery card ("Bold", "Radial"). */
  style: string;
  description: string;
  /** Fixed palette; Classic takes its palette from the restaurant's branding instead. */
  palette: Palette | null;
  /** Primary colours offered as one-tap swatches (the restaurant's own colour is added). */
  swatches: string[];
  fonts: { display: TemplateFont | 'brand'; body: TemplateFont | 'brand' };
  options: TemplateOption[];
  /** Pairs checked before publishing, on top of the base pairs. */
  pairs: ContrastPair[];
};

/** Classic's palettes: DineGrid Guest's own tokens (light and dark). */
export const CLASSIC_PALETTES: Record<'light' | 'dark', Omit<Palette, 'primary' | 'accent'>> = {
  light: {
    background: '#FFFFFF',
    surface: '#FFFFFF',
    text: '#1D1B18',
    muted: '#6B6560',
    onPrimary: '#FFFFFF',
  },
  dark: {
    background: '#141311',
    surface: '#1E1C19',
    text: '#F3EFE9',
    muted: '#B3ACA3',
    onPrimary: '#FFFFFF',
  },
};

export const TEMPLATES: readonly TemplateDefinition[] = [
  {
    id: 'classic',
    name: 'Classic',
    scheme: 'auto',
    style: 'List',
    description:
      "Today's DineGrid menu: clean list rows in your colours, quick to scan on any phone.",
    palette: null,
    swatches: ['#B4471F', '#1F6F5C', '#2F4A8A', '#7A2E5A'],
    fonts: { display: 'brand', body: 'brand' },
    options: ['layout', 'photos', 'descriptions', 'promo'],
    pairs: [],
  },
  {
    id: 'neon-chaat',
    name: 'Neon Chaat',
    scheme: 'dark',
    style: 'Bold',
    description:
      'Street-food energy: marquee strip, outlined display type, stickers and swipeable hero cards.',
    palette: {
      background: '#0D0D10',
      surface: '#17171C',
      text: '#F5F5F7',
      muted: '#A8A8B3',
      primary: '#FF2E7E',
      onPrimary: '#0D0D10',
      accent: '#C8FF1E',
    },
    swatches: ['#FF2E7E', '#C8FF1E', '#FF7A1A', '#3DDCFF'],
    fonts: { display: 'syne', body: 'poppins' },
    options: ['photos', 'descriptions', 'promo', 'restaurantName', 'headline', 'marquee'],
    pairs: [
      { fg: 'accent', bg: 'background', min: 3, where: 'Accent headings on the background' },
      { fg: 'primary', bg: 'background', min: 3, where: 'Primary highlights on the background' },
      { fg: 'onPrimary', bg: 'accent', min: 4.5, where: 'Text on the accent basket bar' },
    ],
  },
  {
    id: 'thali-royale',
    name: 'Thali Royale',
    scheme: 'dark',
    style: 'Radial',
    description: 'Maroon and brass; sections sit as katoris around a thali you tap to browse.',
    palette: {
      background: '#3D101B',
      surface: '#4F1826',
      text: '#FBF5EE',
      muted: '#D9C3C7',
      primary: '#DFB955',
      onPrimary: '#3D101B',
      accent: '#F5E6C8',
    },
    swatches: ['#DFB955', '#E8A35C', '#C9B27C', '#F2D680'],
    fonts: { display: 'playfair', body: 'jakarta' },
    options: ['photos', 'descriptions', 'promo', 'restaurantName', 'platter'],
    pairs: [
      { fg: 'primary', bg: 'background', min: 4.5, where: 'Gold headings and prices' },
      { fg: 'primary', bg: 'surface', min: 3, where: 'Gold highlights on cards' },
    ],
  },
  {
    id: 'ticket-counter',
    name: 'Ticket Counter',
    scheme: 'light',
    style: 'Brutalist',
    description: 'An order slip: mono type, hard shadows, numbered rows and a yellow send bar.',
    palette: {
      background: '#F1F0EA',
      surface: '#FFFFFF',
      text: '#111111',
      muted: '#5C5C57',
      primary: '#FFE03D',
      onPrimary: '#111111',
      accent: '#111111',
    },
    swatches: ['#FFE03D', '#FF8A3D', '#7CE0A3', '#8EC5FF'],
    fonts: { display: 'space-mono', body: 'plex-mono' },
    options: ['photos', 'descriptions', 'promo', 'restaurantName'],
    pairs: [{ fg: 'accent', bg: 'background', min: 4.5, where: 'Ink borders and headings' }],
  },
];

export function templateById(id: string): TemplateDefinition | undefined {
  return TEMPLATES.find((t) => t.id === id);
}

/** An owner's design for the guest menu: a template and what they changed in it. */
export type GuestDesign = {
  templateId: TemplateId;
  /** Only the colours the owner changed; the rest come from the template. */
  colours: Partial<Palette>;
  headingFont: FontChoice;
  bodyFont: FontChoice;
  layout: MenuLayout;
  showPhotos: boolean;
  showDescriptions: boolean;
  showPromo: boolean;
  showRestaurantName: boolean;
  /** Neon Chaat's big headline; empty shows the restaurant's name. */
  headline: string;
  showMarquee: boolean;
  showPlatter: boolean;
  tableActions: TableActionPlacement;
};

export function defaultDesign(templateId: TemplateId = DEFAULT_TEMPLATE): GuestDesign {
  return {
    templateId,
    colours: {},
    headingFont: 'template',
    bodyFont: 'template',
    layout: 'list',
    showPhotos: true,
    showDescriptions: true,
    showPromo: true,
    showRestaurantName: true,
    headline: '',
    showMarquee: true,
    showPlatter: true,
    tableActions: 'tab-bar',
  };
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function oneOf<T extends string>(list: readonly T[], value: unknown, fallback: T): T {
  return (list as readonly unknown[]).includes(value) ? (value as T) : fallback;
}

/**
 * A complete, safe design from anything (a stored row, a preview message): unknown
 * templates fall back to Classic, bad colours and fields to the template's defaults.
 */
export function normaliseDesign(input: unknown): GuestDesign {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const templateId = oneOf(TEMPLATE_IDS, raw.templateId, DEFAULT_TEMPLATE);
  const base = defaultDesign(templateId);
  const rawColours = (raw.colours && typeof raw.colours === 'object' ? raw.colours : {}) as Record<
    string,
    unknown
  >;
  const colours: Partial<Palette> = {};
  for (const role of COLOUR_ROLES) {
    const value = rawColours[role];
    if (isHexColour(value)) colours[role] = value.toUpperCase();
  }
  const headline = typeof raw.headline === 'string' ? raw.headline.trim() : '';
  return {
    templateId,
    colours,
    headingFont: oneOf(FONT_CHOICES, raw.headingFont, base.headingFont),
    bodyFont: oneOf(FONT_CHOICES, raw.bodyFont, base.bodyFont),
    layout: oneOf(MENU_LAYOUTS, raw.layout, base.layout),
    showPhotos: bool(raw.showPhotos, base.showPhotos),
    showDescriptions: bool(raw.showDescriptions, base.showDescriptions),
    showPromo: bool(raw.showPromo, base.showPromo),
    showRestaurantName: bool(raw.showRestaurantName, base.showRestaurantName),
    headline: headline.slice(0, HEADLINE_MAX_LENGTH),
    showMarquee: bool(raw.showMarquee, base.showMarquee),
    showPlatter: bool(raw.showPlatter, base.showPlatter),
    tableActions: oneOf(TABLE_ACTION_PLACEMENTS, raw.tableActions, base.tableActions),
  };
}

/** The restaurant's own branding, which Classic uses and every template can borrow from. */
export type BrandColours = {
  primaryColor: string;
  accentColor: string;
  fontFamily: FontFamily;
  themeMode: 'light' | 'dark' | 'system';
};

/** The schemes a design can show: Classic on "system" follows the phone, so both. */
export function designSchemes(design: GuestDesign, brand: BrandColours): ('light' | 'dark')[] {
  const t = templateById(design.templateId);
  if (t && t.scheme !== 'auto') return [t.scheme];
  return brand.themeMode === 'system' ? ['light', 'dark'] : [brand.themeMode];
}

/** Every colour of a design in one scheme: the template's, the owner's changes on top. */
export function resolvePalette(
  design: GuestDesign,
  brand: BrandColours,
  scheme: 'light' | 'dark',
): Palette {
  const t = templateById(design.templateId);
  const base: Palette = t?.palette ?? {
    ...CLASSIC_PALETTES[scheme],
    primary: brand.primaryColor,
    accent: brand.accentColor,
  };
  return { ...base, ...design.colours };
}

/** Derived colours the guest app needs beside the palette (hairlines, soft fills). */
export function derivedColours(p: Palette) {
  return {
    line: mix(p.surface, p.text, 0.16),
    primarySoft: mix(p.surface, p.primary, 0.16),
  };
}

export type ContrastIssue = ContrastPair & { ratio: number; scheme: 'light' | 'dark' };

/** Pairs that miss their contrast: publishing is refused while any remain. */
export function designContrastIssues(design: GuestDesign, brand: BrandColours): ContrastIssue[] {
  const t = templateById(design.templateId);
  const pairs = [...BASE_PAIRS, ...(t?.pairs ?? [])];
  const issues: ContrastIssue[] = [];
  for (const scheme of designSchemes(design, brand)) {
    const p = resolvePalette(design, brand, scheme);
    for (const pair of pairs) {
      const ratio = contrastRatio(p[pair.fg], p[pair.bg]);
      if (ratio < pair.min) issues.push({ ...pair, ratio, scheme });
    }
  }
  return issues;
}

/** The CSS font stacks for headings and body text. */
export function designFonts(design: GuestDesign, brand: BrandColours) {
  const t = templateById(design.templateId);
  const pick = (choice: FontChoice, fromTemplate: TemplateFont | 'brand' | undefined) => {
    if (choice !== 'template') return FONT_STACKS[choice];
    if (!fromTemplate || fromTemplate === 'brand') return FONT_STACKS[brand.fontFamily];
    return TEMPLATE_FONT_STACKS[fromTemplate];
  };
  return {
    display: pick(design.headingFont, t?.fonts.display),
    body: pick(design.bodyFont, t?.fonts.body),
  };
}

/** Whether `template` offers `option` in the studio (and the guest app honours it). */
export function supports(templateId: TemplateId, option: TemplateOption): boolean {
  return templateById(templateId)?.options.includes(option) ?? false;
}
