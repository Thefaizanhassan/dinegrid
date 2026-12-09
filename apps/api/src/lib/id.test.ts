import { describe, expect, it } from 'vitest';
import { manualClock } from '../../test/helpers/clock';
import { createUuidV7Generator, isUuid, isUuidV7, newId, uuidV7Timestamp } from './id';

const T0 = Date.UTC(2026, 11, 9, 10, 30, 0, 123);

describe('newId (UUIDv7)', () => {
  it('produces canonical lower-case version-7 RFC 9562 UUIDs', () => {
    const id = newId();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(isUuidV7(id)).toBe(true);
  });

  it('encodes the creation time', () => {
    const generate = createUuidV7Generator(manualClock(T0));
    expect(uuidV7Timestamp(generate())).toBe(T0);
  });

  it('is unique and strictly increasing within one millisecond', () => {
    // Inside a Worker request Date.now() often does not advance, so this is the normal case.
    const generate = createUuidV7Generator(manualClock(T0));
    const ids = Array.from({ length: 2_000 }, generate);
    expect(new Set(ids).size).toBe(ids.length);
    for (let i = 1; i < ids.length; i++) expect(ids[i]! > ids[i - 1]!).toBe(true);
  });

  it('borrows the next millisecond when the 12-bit sequence overflows', () => {
    const generate = createUuidV7Generator(manualClock(T0));
    const ids = Array.from({ length: 10_000 }, generate);
    for (let i = 1; i < ids.length; i++) expect(ids[i]! > ids[i - 1]!).toBe(true);
    const last = uuidV7Timestamp(ids.at(-1)!);
    expect(last).toBeGreaterThan(T0);
    expect(last).toBeLessThanOrEqual(T0 + 5); // at least 2048 ids fit in each millisecond
  });

  it('keeps ordering if the clock moves backwards', () => {
    const clock = manualClock(T0);
    const generate = createUuidV7Generator(clock);
    const before = generate();
    clock.set(T0 - 60_000);
    const after = generate();
    expect(after > before).toBe(true);
    expect(uuidV7Timestamp(after)).toBe(T0);
  });

  it('resumes the real timestamp once the clock catches up', () => {
    const clock = manualClock(T0);
    const generate = createUuidV7Generator(clock);
    generate();
    clock.advance(1_000);
    expect(uuidV7Timestamp(generate())).toBe(T0 + 1_000);
  });

  it('places the random bytes and variant bits as specified', () => {
    const generate = createUuidV7Generator(manualClock(0), (bytes) => bytes.fill(0xff));
    // ts=0, sequence = 0xffff & 0x7ff = 0x7ff, variant 10 + 0x3f, remaining random bytes 0xff.
    expect(generate()).toBe('00000000-0000-77ff-bfff-ffffffffffff');
  });

  it('encodes the largest 48-bit timestamp and rejects anything beyond', () => {
    const max = 2 ** 48 - 1;
    expect(uuidV7Timestamp(createUuidV7Generator(manualClock(max))())).toBe(max);
    expect(() => createUuidV7Generator(manualClock(max + 1))()).toThrow(RangeError);
  });
});

describe('isUuid / isUuidV7 / uuidV7Timestamp', () => {
  it('accept only canonical lower-case UUIDs', () => {
    const v4 = '0b9b3c1e-8c4b-4a1e-9f3e-2d1c0b9a8f7e';
    expect(isUuid(v4)).toBe(true);
    expect(isUuidV7(v4)).toBe(false);
    expect(isUuid(v4.toUpperCase())).toBe(false);
    expect(isUuid(`${v4} `)).toBe(false);
    expect(isUuid('not-a-uuid')).toBe(false);
    expect(isUuid(42)).toBe(false);
  });

  it('uuidV7Timestamp rejects non-v7 input', () => {
    expect(() => uuidV7Timestamp('0b9b3c1e-8c4b-4a1e-9f3e-2d1c0b9a8f7e')).toThrow(TypeError);
  });
});
