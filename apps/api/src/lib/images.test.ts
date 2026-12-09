import { describe, expect, it } from 'vitest';
import * as fx from '../../test/helpers/images';
import { imageInfo, readLimited } from './images';

describe('imageInfo', () => {
  it.each([
    ['PNG_120x80', 'image/png'],
    ['JPEG_120x80', 'image/jpeg'],
    ['JPEG_PROG_120x80', 'image/jpeg'],
    ['WEBP_LOSSY_120x80', 'image/webp'],
    ['WEBP_LOSSLESS_120x80', 'image/webp'],
    ['WEBP_ALPHA_120x80', 'image/webp'],
  ] as const)('reads type and size of %s', (name, type) => {
    expect(imageInfo(fx.bytes(fx[name]))).toEqual({ type, width: 120, height: 80 });
  });

  it('rejects SVG, GIF, HTML, empty and truncated files', () => {
    const text = (s: string) => new TextEncoder().encode(s);
    expect(
      imageInfo(text('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')),
    ).toBeNull();
    expect(imageInfo(text('GIF89a\x01\x00\x01\x00'))).toBeNull();
    expect(imageInfo(text('<!doctype html><script>alert(1)</script>'))).toBeNull();
    expect(imageInfo(new Uint8Array())).toBeNull();
    const png = fx.bytes(fx.PNG_120x80);
    expect(imageInfo(png.subarray(0, 20))).toBeNull();
    const jpeg = fx.bytes(fx.JPEG_120x80);
    expect(imageInfo(jpeg.subarray(0, 40))).toBeNull();
    const webp = fx.bytes(fx.WEBP_LOSSY_120x80);
    expect(imageInfo(webp.subarray(0, 16))).toBeNull();
  });
});

describe('readLimited', () => {
  const stream = (chunks: number[]) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const n of chunks) controller.enqueue(new Uint8Array(n));
        controller.close();
      },
    });

  it('returns the body up to the limit and null beyond it', async () => {
    expect((await readLimited(stream([3, 4]), 7))?.byteLength).toBe(7);
    expect(await readLimited(stream([3, 4, 1]), 7)).toBeNull();
    expect((await readLimited(null, 7))?.byteLength).toBe(0);
  });
});
