import type { ApiFailure, ApiSuccess, FieldIssue } from '@dinegrid/shared';

/** A failed request: `status` 0 means the network was unreachable. */
export class GuestApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Per-field problems of a 422 answer, as the server words them. */
    readonly fields: FieldIssue[] = [],
    /** The API's stable error code, when it answered. */
    readonly code: string | null = null,
  ) {
    super(message);
  }
}

/** GET from the DineGrid API on the same origin; resolves with `data` or throws. */
export function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  return request<T>('GET', path, undefined, signal);
}

/** POST, PATCH or DELETE a JSON body (the guest's cookie goes along, same origin). */
export function sendJson<T>(
  method: 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  return request<T>(method, path, body, undefined, headers);
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
  headers: Record<string, string> = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers: {
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      credentials: 'same-origin',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new GuestApiError(0, 'Cannot reach the restaurant. Check your connection and try again.');
  }
  const json = (await res.json().catch(() => null)) as ApiSuccess<T> | ApiFailure | null;
  if (!json || !json.ok) {
    throw new GuestApiError(
      res.status,
      json?.error?.message ?? `Something went wrong (${res.status}). Please try again.`,
      json?.error?.details?.fields ?? [],
      json?.error?.code ?? null,
    );
  }
  return json.data;
}
