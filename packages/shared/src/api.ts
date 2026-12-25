/**
 * The JSON contract every DineGrid API response follows.
 *
 *   success: { ok: true,  data, meta? }
 *   failure: { ok: false, error: { code, message, details?, requestId? } }
 *
 * Clients branch on `ok`, then on the machine-readable `error.code`.
 * `message` is human-readable and may change; `code` values are stable.
 */

export const ERROR_CODES = [
  'BAD_REQUEST', // malformed request (e.g. invalid JSON)
  'VALIDATION_FAILED', // well-formed but invalid input; `details` lists the fields
  'UNAUTHENTICATED', // no valid session
  'FORBIDDEN', // authenticated but not allowed
  'NOT_FOUND', // route or resource does not exist (or is not visible to the caller)
  'CONFLICT', // state conflict, e.g. duplicate or stale version
  'SUBSCRIPTION_INACTIVE', // the restaurant's trial or subscription has ended; `details.status`
  'PLAN_LIMIT_REACHED', // the plan's limit is used up; `details.limit`, `max`, `used`
  'FEATURE_NOT_IN_PLAN', // the restaurant's plan does not include this feature; `details.feature`
  'BILL_REQUIRED', // a table cannot close with orders not billed; `details.waitingOrders`, `unbilledOrders`
  'EMAIL_NOT_VERIFIED', // the account's email address is not verified yet; only the Account section works
  'LOCATION_REQUIRED', // this outlet checks where the guest is; send `location`
  'OUTSIDE_ORDER_AREA', // the guest is outside the outlet's ordering area; `details.reason`: outside | unclear
  'PAYLOAD_TOO_LARGE',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'SERVICE_UNAVAILABLE',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}

/** One invalid input field, as reported in `VALIDATION_FAILED` details. */
export type FieldIssue = {
  /** Dotted path to the field, e.g. `address.pincode` or `items.0.quantity`. */
  path: string;
  message: string;
};

export type ApiErrorDetails = {
  fields?: FieldIssue[];
  [key: string]: unknown;
};

export type ApiErrorBody = {
  code: ErrorCode;
  message: string;
  details?: ApiErrorDetails;
  /** Server-generated id of the failed request; quote it when reporting a problem. */
  requestId?: string;
};

export type ApiMeta = {
  /** Opaque cursor for the next page; absent or null when there are no more pages. */
  nextCursor?: string | null;
};

export type ApiSuccess<T> = {
  ok: true;
  data: T;
  meta?: ApiMeta;
};

export type ApiFailure = {
  ok: false;
  error: ApiErrorBody;
};

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;
