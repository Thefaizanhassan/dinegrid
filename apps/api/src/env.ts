/**
 * Hono environment for the API Worker.
 * `Env` is generated from wrangler.jsonc by `wrangler types` (see worker-configuration.d.ts).
 * Request-scoped variables (request id, auth/tenant context) are added here as later tasks introduce them.
 */
export type AppEnv = {
  Bindings: Env;
};
