import { describe, expect, it } from 'vitest';
import {
  DEFAULT_QR_DESIGN,
  TEMPLATES,
  contrastRatio,
  defaultDesign,
  designContrastIssues,
  designFonts,
  guestDesignSchema,
  mix,
  normaliseDesign,
  normaliseQrDesign,
  qrDesignSchema,
  qrStyleIssues,
  ratioText,
  resolvePalette,
  templateById,
  type BrandColours,
} from './index';

const brand: BrandColours = {
  primaryColor: '#B4471F',
  accentColor: '#1F6F5C',
  fontFamily: 'system',
  themeMode: 'light',
};

describe('colour', () => {
  it('computes WCAG contrast', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#777777')).toBe(1);
    expect(ratioText(4.49)).toBe('4.4:1');
    expect(mix('#000000', '#FFFFFF', 0.5)).toBe('#808080');
  });
});

describe('templates', () => {
  it('every template passes its own contrast checks as designed', () => {
    for (const t of TEMPLATES) {
      expect(designContrastIssues(defaultDesign(t.id), brand), t.id).toEqual([]);
      expect(guestDesignSchema.safeParse(defaultDesign(t.id)).success).toBe(true);
    }
  });

  it('Classic follows the brand; others keep their palette with overrides on top', () => {
    expect(resolvePalette(defaultDesign(), brand, 'light').primary).toBe('#B4471F');
    const neon = { ...defaultDesign('neon-chaat'), colours: { primary: '#3DDCFF' } };
    const p = resolvePalette(neon, brand, 'light');
    expect(p.primary).toBe('#3DDCFF');
    expect(p.background).toBe(templateById('neon-chaat')?.palette?.background);
  });

  it('reports a failing pair and checks both schemes for Classic on system', () => {
    const bad = { ...defaultDesign('ticket-counter'), colours: { muted: '#DDDDDD' } };
    expect(designContrastIssues(bad, brand).map((i) => i.where)).toContain('Muted text on cards');
    const pale = { ...brand, themeMode: 'system' as const, primaryColor: '#F5F5F5' };
    const schemes = designContrastIssues(defaultDesign(), pale).map((i) => i.scheme);
    expect(schemes).toEqual(expect.arrayContaining(['light', 'dark']));
  });

  it('normalises unknown input to safe defaults', () => {
    const d = normaliseDesign({
      templateId: 'nope',
      colours: { primary: 'red', text: '#abcdef' },
      layout: 'grid',
      headline: 'x'.repeat(99),
    });
    expect(d.templateId).toBe('classic');
    expect(d.colours).toEqual({ text: '#ABCDEF' });
    expect(d.layout).toBe('grid');
    expect(d.headline).toHaveLength(40);
    expect(normaliseDesign(null)).toEqual(defaultDesign());
  });

  it('picks template fonts unless the owner chose a system font', () => {
    expect(designFonts(defaultDesign('thali-royale'), brand).display).toContain('Playfair');
    const d = { ...defaultDesign('thali-royale'), headingFont: 'mono' as const };
    expect(designFonts(d, brand).display).toContain('monospace');
  });
});

describe('QR designs', () => {
  it('accepts the default and refuses unreadable codes', () => {
    expect(qrStyleIssues(DEFAULT_QR_DESIGN.qr)).toEqual([]);
    const inverted = { ...DEFAULT_QR_DESIGN.qr, foreground: '#FFFFFF', background: '#111111' };
    expect(qrStyleIssues(inverted)).toHaveLength(2);
    const faint = { ...DEFAULT_QR_DESIGN.qr, foreground: '#999999' };
    expect(qrStyleIssues(faint)[0]).toMatch(/too close/);
    expect(qrDesignSchema.safeParse({ ...DEFAULT_QR_DESIGN, qr: faint }).success).toBe(false);
    expect(qrDesignSchema.safeParse(DEFAULT_QR_DESIGN).success).toBe(true);
  });

  it('normalises stored values and drops an unreadable style', () => {
    const d = normaliseQrDesign({ qr: { foreground: '#EEEEEE' }, stand: { headline: 'Hi' } });
    expect(d.qr).toEqual(DEFAULT_QR_DESIGN.qr);
    expect(d.stand.headline).toBe('Hi');
  });
});
