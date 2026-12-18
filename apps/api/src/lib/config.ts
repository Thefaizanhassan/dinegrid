/**
 * Typed reads of the Worker's vars (wrangler.jsonc). Vars are plain strings; these helpers
 * give them one meaning each, with the safe interpretation as the default.
 */

/** Local development (`pnpm dev`) and automated tests: the only places checks may be skipped. */
/**
 * Whether menu prices include GST. The owner has not decided yet (docs/checklist.md,
 * "Inputs needed"); until then GST is added on top of menu prices, as most restaurant menus
 * in India are printed (D-125). The guest app reads it with the menu; each order stores the
 * choice it was priced with, so changing it later does not change placed orders.
 */
export const PRICES_INCLUDE_TAX = false;

export function isDevelopment(env: Pick<Env, 'APP_ENV'>): boolean {
  return env.APP_ENV === 'local' || env.APP_ENV === 'test';
}

/** New restaurants wait for Super Admin approval only when this is exactly "true". */
export function registrationRequiresApproval(
  env: Pick<Env, 'REGISTRATION_REQUIRES_APPROVAL'>,
): boolean {
  return env.REGISTRATION_REQUIRES_APPROVAL.trim().toLowerCase() === 'true';
}
