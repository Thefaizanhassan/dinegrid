/**
 * Typed reads of the Worker's vars (wrangler.jsonc). Vars are plain strings; these helpers
 * give them one meaning each, with the safe interpretation as the default.
 */

/** Local development (`pnpm dev`) and automated tests: the only places checks may be skipped. */
export function isDevelopment(env: Pick<Env, 'APP_ENV'>): boolean {
  return env.APP_ENV === 'local' || env.APP_ENV === 'test';
}

/** New restaurants wait for Super Admin approval only when this is exactly "true". */
export function registrationRequiresApproval(
  env: Pick<Env, 'REGISTRATION_REQUIRES_APPROVAL'>,
): boolean {
  return env.REGISTRATION_REQUIRES_APPROVAL.trim().toLowerCase() === 'true';
}
