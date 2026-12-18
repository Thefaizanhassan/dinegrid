import { systemClock, type Clock } from './time';

/**
 * UUIDv7 identifiers (RFC 9562): 48-bit Unix-ms timestamp, then randomness.
 * They sort by creation time, which keeps D1 index inserts append-mostly and gives
 * cursor pagination a natural order.
 *
 * Layout: tttttttt-tttt-7sss-vrrr-rrrrrrrrrrrr
 *   t = timestamp ms, 7 = version, s = 12-bit sequence (RFC 9562 §6.2 method 1),
 *   v = variant (10xx), r = 62 random bits.
 *
 * Within one millisecond the 12-bit sequence increments, so ids from one generator are
 * strictly increasing even when `Date.now()` does not advance (as inside a Worker request).
 * The sequence starts at a random value below 2048, leaving at least 2048 ids per
 * millisecond; on overflow the timestamp borrows the next millisecond. If the clock goes
 * backwards, the generator keeps using the last timestamp so ordering is preserved.
 */

export type RandomFill = (bytes: Uint8Array) => void;

const defaultRandomFill: RandomFill = (bytes) => {
  crypto.getRandomValues(bytes);
};

const MAX_TIMESTAMP = 2 ** 48 - 1;
const MAX_SEQUENCE = 0xfff;

export function createUuidV7Generator(
  clock: Clock = systemClock,
  randomFill: RandomFill = defaultRandomFill,
): () => string {
  let lastMs = -1;
  let sequence = 0;
  const random = new Uint8Array(10);
  const byte = (i: number) => random[i] ?? 0;
  const randomSequence = () => ((byte(0) << 8) | byte(1)) & 0x7ff;

  return function uuidV7(): string {
    randomFill(random);
    const now = clock.now();

    if (now > lastMs) {
      lastMs = now;
      sequence = randomSequence();
    } else if (sequence < MAX_SEQUENCE) {
      sequence += 1;
    } else {
      lastMs += 1;
      sequence = randomSequence();
    }
    if (!Number.isSafeInteger(lastMs) || lastMs < 0 || lastMs > MAX_TIMESTAMP) {
      throw new RangeError(`clock value ${lastMs} cannot be encoded in a UUIDv7`);
    }

    const bytes = new Uint8Array(16);
    // 48-bit big-endian timestamp. Split to stay within 32-bit bitwise operations.
    const high = Math.floor(lastMs / 2 ** 32);
    const low = lastMs >>> 0;
    bytes[0] = (high >>> 8) & 0xff;
    bytes[1] = high & 0xff;
    bytes[2] = (low >>> 24) & 0xff;
    bytes[3] = (low >>> 16) & 0xff;
    bytes[4] = (low >>> 8) & 0xff;
    bytes[5] = low & 0xff;
    bytes[6] = 0x70 | (sequence >>> 8);
    bytes[7] = sequence & 0xff;
    bytes[8] = 0x80 | (byte(2) & 0x3f);
    bytes.set(random.subarray(3, 10), 9);

    let out = '';
    bytes.forEach((value, i) => {
      if (i === 4 || i === 6 || i === 8 || i === 10) out += '-';
      out += value.toString(16).padStart(2, '0');
    });
    return out;
  };
}

/** Generates a new UUIDv7 primary key. */
export const newId = createUuidV7Generator();

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** True for a canonical lower-case UUID of any standard version. */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

/** True for a canonical lower-case UUIDv7, the format of every DineGrid id. */
export function isUuidV7(value: unknown): value is string {
  return typeof value === 'string' && UUID_V7_PATTERN.test(value);
}

/** Creation time (epoch ms) encoded in a UUIDv7. */
export function uuidV7Timestamp(id: string): number {
  if (!isUuidV7(id)) {
    throw new TypeError('not a UUIDv7');
  }
  return parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
}
