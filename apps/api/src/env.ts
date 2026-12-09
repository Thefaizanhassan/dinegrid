/**
 * Hono environment for the API Worker.
 * `Env` is generated from wrangler.jsonc by `wrangler types` (see worker-configuration.d.ts).
 * Request-scoped variables are added here as tasks introduce them (auth/tenant context next).
 */
export type AppEnv = {
  Bindings: Env;
  Variables: {
    /** Server-generated UUIDv7 for this request (see middleware/request-id.ts). */
    requestId: string;
  };
};
