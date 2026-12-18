/**
 * Branding constants (Task 1.11), kept free of validation code so the guest app can use
 * them without bundling the schemas (Task 2.6). Re-exported by `profile.ts`.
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
