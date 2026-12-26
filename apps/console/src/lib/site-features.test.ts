import { PLAN_FEATURES, RELEASED_PLAN_FEATURES } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { featureBySlug, FEATURES, nextFeatures } from './site-features';

describe('the features the public website describes', () => {
  it('has one address and one name for each', () => {
    expect(new Set(FEATURES.map((f) => f.slug)).size).toBe(FEATURES.length);
    expect(new Set(FEATURES.map((f) => f.name)).size).toBe(FEATURES.length);
    for (const f of FEATURES) expect(f.slug).toMatch(/^[a-z]+(-[a-z]+)*$/);
  });

  it('names nothing DineGrid does not deliver yet', () => {
    for (const f of FEATURES) if (f.needs) expect(RELEASED_PLAN_FEATURES).toContain(f.needs);
    const later = PLAN_FEATURES.filter((f) => !RELEASED_PLAN_FEATURES.includes(f));
    expect(later.length).toBeGreaterThan(0);
    const text = JSON.stringify(FEATURES);
    expect(text).not.toMatch(/\bAPI\b|custom domain|priority support|reservation/i);
  });

  it('says what each does, gives and needs', () => {
    for (const f of FEATURES) {
      expect(f.does.length, f.slug).toBeGreaterThanOrEqual(3);
      expect(f.benefits.length, f.slug).toBeGreaterThanOrEqual(2);
      expect(f.steps.length, f.slug).toBe(3);
      expect(f.know.length, f.slug).toBeGreaterThanOrEqual(1);
    }
  });

  it('finds a page by its address and suggests three others', () => {
    expect(featureBySlug('kitchen-display')?.name).toBe('Kitchen display');
    expect(featureBySlug('nope')).toBeUndefined();
    expect(featureBySlug(undefined)).toBeUndefined();
    for (const f of FEATURES) {
      const next = nextFeatures(f);
      expect(next).toHaveLength(3);
      expect(next).not.toContain(f);
    }
  });
});
