import type { ApiFailure, ApiSuccess } from '@dinegrid/shared';

/** A failed request: `status` 0 means the network was unreachable. */
export class GuestApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** GET from the DineGrid API on the same origin; resolves with `data` or throws. */
export async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      headers: { accept: 'application/json' },
      credentials: 'same-origin',
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new GuestApiError(0, 'Cannot reach the menu. Check your connection and try again.');
  }
  const json = (await res.json().catch(() => null)) as ApiSuccess<T> | ApiFailure | null;
  if (!json || !json.ok) {
    throw new GuestApiError(
      res.status,
      json?.error?.message ?? `Something went wrong (${res.status}). Please try again.`,
    );
  }
  return json.data;
}
