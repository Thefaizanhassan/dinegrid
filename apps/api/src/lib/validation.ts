import type { FieldIssue } from '@dinegrid/shared';
import type { Context } from 'hono';
import type { z } from 'zod';
import { errors } from './errors';

/** Default maximum JSON body size. Endpoints that need more pass their own limit. */
export const DEFAULT_MAX_JSON_BYTES = 16 * 1024;

export function toFieldIssues(error: z.ZodError): FieldIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join('.') || '(root)',
    message: issue.message,
  }));
}

/** Validates any value (params, query, parsed body) and throws 422 with field issues. */
export function parseWith<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw errors.validation(toFieldIssues(result.error));
  return result.data;
}

/**
 * Reads and validates a JSON request body.
 * - requires `Content-Type: application/json` (also a CSRF defence: HTML forms cannot send it)
 * - enforces a size limit before parsing
 * - malformed JSON → 400 BAD_REQUEST; schema failure → 422 VALIDATION_FAILED with field issues
 */
export async function readJson<S extends z.ZodType>(
  c: Context,
  schema: S,
  maxBytes = DEFAULT_MAX_JSON_BYTES,
): Promise<z.output<S>> {
  const contentType = c.req.header('content-type')?.toLowerCase() ?? '';
  if (!contentType.startsWith('application/json')) {
    throw errors.badRequest('Content-Type must be application/json');
  }
  const declared = Number(c.req.header('content-length') ?? '0');
  if (declared > maxBytes) throw errors.payloadTooLarge();

  const text = await c.req.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) throw errors.payloadTooLarge();

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw errors.badRequest('Request body is not valid JSON');
  }
  return parseWith(schema, body);
}
