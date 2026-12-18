import { env } from 'cloudflare:workers';
import { createApp } from '../../src/app';
import type { OtpSender } from '../../src/lib/otp';
import type { GatewayFactory } from '../../src/lib/payments/gateway';
import type { Clock } from '../../src/lib/time';

/**
 * A small client for route tests: JSON bodies, a cookie jar for the session cookie, and a
 * fixed client IP (each test can use its own IP so rate limits do not leak between tests).
 */
export function testClient(
  options: {
    clock?: Clock;
    /** Who sends one-time codes (default: whatever OTP_PROVIDER says, normally nobody). */
    otpSender?: OtpSender | null;
    /** The payment gateway (default: Razorpay over the network, which tests never reach). */
    paymentGateway?: GatewayFactory;
    ip?: string;
    /** Binding overrides, e.g. `{ APP_ENV: 'production', TURNSTILE_SECRET_KEY: '…' }`. */
    env?: Partial<Env>;
    /** Adds test-only routes to the app (e.g. to exercise a middleware in isolation). */
    configure?: (app: ReturnType<typeof createApp>) => void;
  } = {},
) {
  const app = createApp({
    ...(options.clock ? { clock: options.clock } : {}),
    ...(options.otpSender !== undefined ? { otpSender: options.otpSender } : {}),
    ...(options.paymentGateway ? { paymentGateway: options.paymentGateway } : {}),
  });
  options.configure?.(app);
  const bindings: Env = { ...env, ...options.env };
  let cookie: string | undefined;
  const ip =
    options.ip ?? `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

  async function request(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    const raw = body instanceof Uint8Array;
    const init: RequestInit = {
      method,
      headers: {
        'cf-connecting-ip': ip,
        ...(body === undefined || raw ? {} : { 'content-type': 'application/json' }),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      ...(body === undefined ? {} : { body: raw ? body : JSON.stringify(body) }),
    };
    const res = await app.request(`http://dinegrid.test${path}`, init, bindings);
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      const [pair] = setCookie.split(';');
      const value = pair?.split('=').slice(1).join('=');
      cookie = value ? pair : undefined;
    }
    const data = new Uint8Array(await res.arrayBuffer());
    const isJson = (res.headers.get('content-type') ?? '').includes('application/json');
    const text = isJson ? new TextDecoder().decode(data) : '';
    const json = text ? (JSON.parse(text) as Record<string, any>) : undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
    return { res, status: res.status, body: json, bytes: data, setCookie };
  }

  return {
    request,
    get: (path: string, headers?: Record<string, string>) =>
      request('GET', path, undefined, headers),
    post: (path: string, body?: unknown, headers?: Record<string, string>) =>
      request('POST', path, body, headers),
    patch: (path: string, body?: unknown) => request('PATCH', path, body),
    put: (path: string, body?: unknown) => request('PUT', path, body),
    delete: (path: string) => request('DELETE', path),
    /** Sends raw bytes (e.g. an image upload) with the given Content-Type. */
    upload: (path: string, bytes: Uint8Array, contentType: string, method = 'PUT') =>
      request(method, path, bytes, { 'content-type': contentType }),
    get cookie() {
      return cookie;
    },
    set cookie(value: string | undefined) {
      cookie = value;
    },
  };
}

export type TestClient = ReturnType<typeof testClient>;
