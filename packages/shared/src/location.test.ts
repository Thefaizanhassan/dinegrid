import { describe, expect, it } from 'vitest';
import {
  checkOrderArea,
  distanceMeters,
  guestLocationSchema,
  orderRadiusSchema,
  outletLocationSchema,
} from './location';

const outlet = { latitude: 12.971599, longitude: 77.594566 };
/** A point `m` metres north (one degree of latitude is about 111,195 m). */
const north = (m: number, accuracyM = 10) => ({
  latitude: outlet.latitude + m / 111_195,
  longitude: outlet.longitude,
  accuracyM,
});

describe('distanceMeters', () => {
  it('measures along the ground', () => {
    expect(distanceMeters(outlet, outlet)).toBe(0);
    expect(distanceMeters(outlet, north(250))).toBeCloseTo(250, 0);
    // Bengaluru to Chennai is about 290 km; across the date line is short.
    const chennai = { latitude: 13.0827, longitude: 80.2707 };
    expect(distanceMeters(outlet, chennai) / 1000).toBeCloseTo(290.2, 0);
    expect(distanceMeters(chennai, outlet)).toBeCloseTo(distanceMeters(outlet, chennai), 6);
    expect(
      distanceMeters({ latitude: 0, longitude: 179.999 }, { latitude: 0, longitude: -179.999 }),
    ).toBeLessThan(230);
  });
});

describe('checkOrderArea', () => {
  it('accepts inside the distance and refuses outside it', () => {
    expect(checkOrderArea(outlet, 100, north(0))).toBe('inside');
    expect(checkOrderArea(outlet, 100, north(99))).toBe('inside');
    expect(checkOrderArea(outlet, 100, north(150))).toBe('outside');
    expect(checkOrderArea(outlet, 200, north(150))).toBe('inside');
  });

  it('never lets a vague position in, but says it was vague', () => {
    expect(checkOrderArea(outlet, 100, north(900, 3000))).toBe('unclear');
    expect(checkOrderArea(outlet, 100, north(5000, 3000))).toBe('outside');
  });
});

describe('schemas', () => {
  it('takes real coordinates, to six decimals', () => {
    expect(outletLocationSchema.parse({ latitude: 12.97159912, longitude: 77.5945661 })).toEqual(
      outlet,
    );
    for (const bad of [
      { latitude: 91, longitude: 0 },
      { latitude: 0, longitude: 181 },
      { latitude: 0, longitude: 0 },
      { latitude: '12', longitude: 77 },
      { latitude: NaN, longitude: 77 },
    ]) {
      expect(outletLocationSchema.safeParse(bad).success).toBe(false);
    }
    expect(guestLocationSchema.safeParse({ ...outlet, accuracyM: -1 }).success).toBe(false);
  });

  it('takes the usual distances and any other from 10 m to 50 km', () => {
    for (const ok of [10, 100, 350, 500, 50_000]) {
      expect(orderRadiusSchema.safeParse(ok).success).toBe(true);
    }
    for (const bad of [0, 9, 50_001, 12.5, -100]) {
      expect(orderRadiusSchema.safeParse(bad).success).toBe(false);
    }
  });
});
