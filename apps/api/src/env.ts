import type { Clock } from './lib/time';

/** The signed-in user and session, set by the session middleware (middleware/auth.ts). */
export type AuthContext = {
  user: {
    id: string;
    email: string;
    displayName: string;
    platformRole: 'super_admin' | null;
  };
  session: {
    id: string;
    activeTenantId: string | null;
    idleExpiresAt: number;
    absoluteExpiresAt: number;
  };
};

/**
 * Hono environment for the API Worker.
 * `Env` is generated from wrangler.jsonc by `wrangler types` (see worker-configuration.d.ts).
 */
export type AppEnv = {
  Bindings: Env;
  Variables: {
    /** Server-generated UUIDv7 for this request (see middleware/request-id.ts). */
    requestId: string;
    /** Source of "now" for this request; tests substitute a manual clock. */
    clock: Clock;
    /** Present when the request carries a valid session cookie. */
    auth: AuthContext | undefined;
  };
};
