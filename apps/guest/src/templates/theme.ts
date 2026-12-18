import {
  derivedColours,
  designFonts,
  designSchemes,
  normaliseDesign,
  readableOn,
  resolvePalette,
  templateById,
  type GuestDesign,
  type PublicTableDto,
} from '@dinegrid/shared';
import type { CSSProperties } from 'react';

type Restaurant = PublicTableDto['restaurant'];

/** The design to show: the published one, or Classic as it always looked. */
export function designOf(restaurant: Restaurant, override: GuestDesign | null): GuestDesign {
  return normaliseDesign(override ?? restaurant.design);
}

/** `light` or `dark` for a fixed template, otherwise the restaurant's own setting. */
export function schemeOf(design: GuestDesign, restaurant: Restaurant) {
  const t = templateById(design.templateId);
  return t && t.scheme !== 'auto' ? t.scheme : restaurant.themeMode;
}

/**
 * CSS variables for the page. Classic sets only what the owner changed, so its light,
 * dark and "follow the phone" schemes keep working; a template sets its whole palette.
 */
export function designStyle(design: GuestDesign, restaurant: Restaurant): CSSProperties {
  const fonts = designFonts(design, restaurant);
  const vars: Record<string, string> = {
    '--guest-primary': restaurant.primaryColor,
    '--guest-accent': restaurant.accentColor,
    '--guest-font-display': fonts.display,
    '--guest-font-body': fonts.body,
    fontFamily: fonts.body,
  };
  const isClassic = design.templateId === 'classic';
  const [scheme = 'light'] = designSchemes(design, restaurant);
  const p = resolvePalette(design, restaurant, scheme);
  const set = (role: keyof typeof p, name: string) => {
    if (!isClassic || design.colours[role] !== undefined) vars[name] = p[role];
  };
  set('primary', '--guest-primary');
  set('accent', '--guest-accent');
  set('background', '--guest-bg');
  set('surface', '--guest-card');
  set('text', '--guest-ink');
  set('muted', '--guest-muted');
  set('onPrimary', '--guest-on-primary');
  if (!isClassic || design.colours.surface || design.colours.text) {
    const d = derivedColours(p);
    vars['--guest-line'] = d.line;
    vars['--guest-primary-soft'] = d.primarySoft;
  }
  // Text on the accent (Classic's promo strip): the brand's accent can be light or dark.
  vars['--guest-on-accent'] = readableOn(vars['--guest-accent'] ?? p.accent);
  return vars as CSSProperties;
}

/** The page colour around the menu column, so wide screens match the template. */
export function pageColour(design: GuestDesign, restaurant: Restaurant): string | null {
  if (design.templateId === 'classic' && !design.colours.background) return null;
  const [scheme = 'light'] = designSchemes(design, restaurant);
  return resolvePalette(design, restaurant, scheme).background;
}
