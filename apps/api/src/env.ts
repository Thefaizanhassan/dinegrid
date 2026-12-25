import type { MembershipRole } from '@dinegrid/shared';
import type { OtpSender } from './lib/otp';
import type { GatewayFactory } from './lib/payments/gateway';
import type { Clock } from './lib/time';

/** The signed-in user and session, set by the session middleware (middleware/auth.ts). */
export type AuthContext = {
  user: {
    id: string;
    email: string;
    displayName: string;
    phoneE164: string | null;
    platformRole: 'super_admin' | null;
    /** False until the email link is opened (D-227). */
    emailVerified: boolean;
    /** An owner or Super Admin who has not verified (D-245): only the Account section works. */
    mustVerifyEmail: boolean;
  };
  session: {
    id: string;
    activeTenantId: string | null;
    idleExpiresAt: number;
    absoluteExpiresAt: number;
  };
};

/** The restaurant a request works in, set by the tenant middleware (middleware/tenant.ts). */
export type TenantContext = {
  tenant: {
    id: string;
    slug: string;
    name: string;
    status: 'pending' | 'active' | 'suspended' | 'closed';
  };
  membership: {
    id: string;
    role: MembershipRole;
    allBranches: boolean;
    /** The branches a branch-limited member works in; empty when `allBranches`. */
    branchIds: string[];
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
    /**
     * A code sender given to `createApp` (tests); undefined means "use OTP_PROVIDER".
     * Read it through `otpSender(c)` (modules/customers/routes.ts).
     */
    otpSenderOverride: OtpSender | null | undefined;
    /** A gateway given to `createApp` (tests); undefined means Razorpay over the network. */
    gatewayFactoryOverride: GatewayFactory | undefined;
    /** Present when the request carries a valid session cookie. */
    auth: AuthContext | undefined;
    /** Present on tenant-scoped routes, after the membership has been verified. */
    tenant: TenantContext | undefined;
  };
};

// Secrets are not in wrangler.jsonc, so `wrangler types` cannot see them. They are declared
// optional on purpose: code must handle a secret that has not been configured yet.
export interface Secrets {
  /** Cloudflare Turnstile secret key (`wrangler secret put TURNSTILE_SECRET_KEY`). */
  TURNSTILE_SECRET_KEY?: string;
  /**
   * 32 random bytes, base64 (`openssl rand -base64 32`): encrypts each restaurant's payment
   * gateway secrets in the database (Task 4.5, D-195). Without it, keys cannot be saved
   * and online payment stays off. Changing it makes saved keys unreadable: owners then
   * enter them again. Never committed; `wrangler secret put PAYMENT_CREDENTIALS_KEY`.
   */
  PAYMENT_CREDENTIALS_KEY?: string;
}

// `Env` (used by the app) and `Cloudflare.Env` (used by `cloudflare:workers`) are separate
// generated interfaces; both get the secrets.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- declaration merging
  interface Env extends Secrets {}
  // eslint-disable-next-line @typescript-eslint/no-namespace -- merging into the generated namespace
  namespace Cloudflare {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- declaration merging
    interface Env extends Secrets {}
  }
}
