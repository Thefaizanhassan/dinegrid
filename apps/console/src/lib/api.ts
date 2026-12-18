import type { ApiFailure, ApiMeta, ApiSuccess, ErrorCode, FieldIssue } from '@dinegrid/shared';

/** A failed API call, carrying the server's error code, message and details. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK_ERROR',
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }

  get fields(): FieldIssue[] {
    return Array.isArray(this.details.fields) ? (this.details.fields as FieldIssue[]) : [];
  }

  get reason(): string | undefined {
    return typeof this.details.reason === 'string' ? this.details.reason : undefined;
  }
}

type Options = {
  body?: unknown;
  raw?: Blob;
  contentType?: string;
  signal?: AbortSignal;
  /** Extra request headers, e.g. `Idempotency-Key`. */
  headers?: Record<string, string>;
};

/**
 * Calls the DineGrid API on the same origin. The session cookie travels automatically
 * (it is HttpOnly: this code never sees it). Resolves with `data`, or throws ApiError.
 */
export async function request<T>(method: string, path: string, options: Options = {}) {
  const headers: Record<string, string> = { ...options.headers, accept: 'application/json' };
  let body: BodyInit | undefined;
  if (options.raw) {
    body = options.raw;
    headers['content-type'] = options.contentType ?? options.raw.type;
  } else if (options.body !== undefined) {
    body = JSON.stringify(options.body);
    headers['content-type'] = 'application/json';
  }
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      ...(body === undefined ? {} : { body }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach DineGrid. Check your connection.');
  }
  const json = (await res.json().catch(() => null)) as ApiSuccess<T> | ApiFailure | null;
  if (!json || !json.ok) {
    const error = json?.error;
    throw new ApiError(
      res.status,
      error?.code ?? 'INTERNAL_ERROR',
      error?.message ?? `Unexpected response (${res.status})`,
      error?.details ?? {},
    );
  }
  return { data: json.data, meta: json.meta ?? ({} as ApiMeta) };
}

export const api = {
  get: async <T>(path: string, signal?: AbortSignal) =>
    (await request<T>('GET', path, signal ? { signal } : {})).data,
  page: <T>(path: string) => request<T>('GET', path),
  post: async <T>(path: string, body: unknown = {}, headers?: Record<string, string>) =>
    (await request<T>('POST', path, headers ? { body, headers } : { body })).data,
  patch: async <T>(path: string, body: unknown) => (await request<T>('PATCH', path, { body })).data,
  put: async <T>(path: string, body: unknown) => (await request<T>('PUT', path, { body })).data,
  del: async <T>(path: string, body?: unknown) =>
    (await request<T>('DELETE', path, body === undefined ? {} : { body })).data,
  upload: async <T>(path: string, file: File) =>
    (await request<T>('PUT', path, { raw: file, contentType: file.type })).data,
};

/** A readable sentence for any error thrown by the API helpers. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'SUBSCRIPTION_INACTIVE') {
      return 'Your subscription has ended, so changes are paused. Renew it to continue.';
    }
    if (error.code === 'FEATURE_NOT_IN_PLAN') {
      return 'Your plan does not include this. Move up a plan on the Subscription page to use it.';
    }
    if (error.code === 'PLAN_LIMIT_REACHED') {
      const d = error.details as { limit?: string; max?: number };
      const what =
        d.limit === 'maxBranches'
          ? 'outlets'
          : d.limit === 'maxStaff'
            ? 'staff seats'
            : d.limit === 'maxTables'
              ? 'tables'
              : 'storage';
      return `Your plan allows ${d.max ?? 'a limited number of'} ${what === 'storage' ? 'MB of storage' : what}. Upgrade to add more.`;
    }
    if (error.reason === 'tenant_pending') return 'This restaurant is waiting for approval.';
    if (error.reason === 'tenant_suspended')
      return 'This restaurant is suspended. Contact DineGrid support.';
    if (error.reason === 'no_active_tenant') return 'Choose a restaurant first.';
    return error.message;
  }
  return 'Something went wrong. Please try again.';
}
