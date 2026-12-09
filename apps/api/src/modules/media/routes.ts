import { Hono } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import { errors } from '../../lib/errors';
import { isUuid } from '../../lib/id';
import { findPublicMedia } from './repo';

/**
 * `/api/v1/media/:mediaId`: public delivery of branding images. Ids are never reused and
 * a new upload gets a new id, so responses can be cached for a year. The stored content
 * type (checked from the bytes at upload) is sent with `nosniff` and a CSP that forbids
 * scripts, so a file can never run as a page.
 */
export const mediaRoutes = new Hono<AppEnv>().get('/:mediaId', async (c) => {
  const id = c.req.param('mediaId');
  const media = isUuid(id) ? await findPublicMedia(createDb(c.env.DB), id) : undefined;
  if (!media) throw errors.notFound('Image');
  const object = await c.env.MEDIA.get(media.r2Key);
  if (!object) throw errors.notFound('Image');
  const etag = `"${media.sha256}"`;
  const headers = {
    'Content-Type': media.contentType,
    'Cache-Control': 'public, max-age=31536000, immutable',
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy': 'same-site',
  };
  if (c.req.header('if-none-match') === etag) {
    await object.body.cancel();
    return c.body(null, 304, headers);
  }
  return c.body(object.body, 200, { ...headers, 'Content-Length': String(media.byteSize) });
});
