import {
  callbackUrlSchema,
  INTEGRATION_STATUSES,
  integrationDecisionSchema,
  itemMappingSchema,
  requestIntegrationSchema,
  setProviderSchema,
  type IntegrationStatus,
} from '@dinegrid/shared';
import { Hono, type Context } from 'hono';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import { errors } from '../../lib/errors';
import { created, ok } from '../../lib/response';
import { readJson } from '../../lib/validation';
import { superAdminRequired } from '../../middleware/auth';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import * as admin from './admin';
import { receiveDelivery } from './intake';
import * as service from './service';

const origin = (c: Context<AppEnv>) => new URL(c.req.url).origin;
const noStore = (c: Context<AppEnv>) => c.header('Cache-Control', 'no-store');

/** The restaurant's connections (D-216), mounted at `/api/v1/tenant`. */
export const integrationRoutes = new Hono<AppEnv>()
  .use('/integrations', tenantContext())
  .use('/integrations/*', tenantContext())

  .get('/integrations', async (c) => {
    noStore(c);
    return ok(c, await service.view(tenantDb(c), requireTenant(c), c.env, origin(c)));
  })

  .post('/integrations', async (c) => {
    const input = await readJson(c, requestIntegrationSchema);
    const integration = await service.request(
      tenantDb(c),
      requireTenant(c),
      input,
      c.var.clock.now(),
      auditActor(c),
      origin(c),
    );
    noStore(c);
    return created(c, { integration });
  })

  .get('/integrations/:id', async (c) => {
    noStore(c);
    const integration = await service.detail(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      origin(c),
    );
    return ok(c, { integration });
  })

  .post('/integrations/:id/connect', async (c) => {
    noStore(c);
    const result = await service.issueSecret(
      tenantDb(c),
      requireTenant(c),
      c.env,
      c.req.param('id'),
      'connect',
      c.var.clock.now(),
      auditActor(c),
      origin(c),
    );
    return ok(c, result);
  })

  .post('/integrations/:id/rotate-secret', async (c) => {
    noStore(c);
    const result = await service.issueSecret(
      tenantDb(c),
      requireTenant(c),
      c.env,
      c.req.param('id'),
      'rotate',
      c.var.clock.now(),
      auditActor(c),
      origin(c),
    );
    return ok(c, result);
  })

  .post('/integrations/:id/disconnect', async (c) => {
    noStore(c);
    const integration = await service.disconnect(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      c.var.clock.now(),
      auditActor(c),
      origin(c),
    );
    return ok(c, { integration });
  })

  .put('/integrations/:id/callback', async (c) => {
    const { callbackUrl } = await readJson(c, callbackUrlSchema);
    noStore(c);
    const integration = await service.setCallback(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      callbackUrl,
      c.var.clock.now(),
      auditActor(c),
      origin(c),
    );
    return ok(c, { integration });
  })

  .put('/integrations/:id/mappings', async (c) => {
    const input = await readJson(c, itemMappingSchema);
    noStore(c);
    const integration = await service.setMapping(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      input,
      c.var.clock.now(),
      auditActor(c),
      origin(c),
    );
    return ok(c, { integration });
  })

  .delete('/integrations/:id/mappings/:ref', async (c) => {
    noStore(c);
    const integration = await service.removeMapping(
      tenantDb(c),
      requireTenant(c),
      c.req.param('id'),
      decodeURIComponent(c.req.param('ref')),
      c.var.clock.now(),
      auditActor(c),
      origin(c),
    );
    return ok(c, { integration });
  });

/** The Super Admin's view (D-216), mounted at `/api/v1/platform`. */
export const adminIntegrationRoutes = new Hono<AppEnv>()
  .use('/integrations', superAdminRequired)
  .use('/integrations/*', superAdminRequired)
  .use('/integration-providers', superAdminRequired)
  .use('/integration-providers/*', superAdminRequired)

  .get('/integration-providers', async (c) => {
    noStore(c);
    return ok(c, { providers: await admin.providers(createDb(c.env.DB)) });
  })

  .put('/integration-providers/:code', async (c) => {
    const input = await readJson(c, setProviderSchema);
    noStore(c);
    const providers = await admin.setProvider(
      createDb(c.env.DB),
      c.req.param('code'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { providers });
  })

  .get('/integrations', async (c) => {
    const status = c.req.query('status') ?? null;
    if (status !== null && !(INTEGRATION_STATUSES as readonly string[]).includes(status)) {
      throw errors.validation([{ path: 'status', message: 'Unknown status' }]);
    }
    noStore(c);
    const integrations = await admin.listAll(
      createDb(c.env.DB),
      origin(c),
      status as IntegrationStatus | null,
    );
    return ok(c, { integrations });
  })

  .get('/integrations/:id', async (c) => {
    noStore(c);
    const integration = await admin.adminDetail(createDb(c.env.DB), c.req.param('id'), origin(c));
    return ok(c, { integration });
  })

  .post('/integrations/:id/decision', async (c) => {
    const input = await readJson(c, integrationDecisionSchema);
    noStore(c);
    const integration = await admin.decide(
      createDb(c.env.DB),
      c.req.param('id'),
      input,
      c.var.clock.now(),
      auditActor(c),
      origin(c),
    );
    return ok(c, { integration });
  });

const DELIVERY_MAX_BYTES = 128 * 1024;

/** `POST /api/v1/webhooks/orders/:token`: orders from an authorised partner (see intake.ts). */
export const orderWebhookRoutes = new Hono<AppEnv>().post('/orders/:token', async (c) => {
  if (Number(c.req.header('content-length') ?? '0') > DELIVERY_MAX_BYTES) {
    throw errors.payloadTooLarge();
  }
  const body = await c.req.text();
  if (new TextEncoder().encode(body).byteLength > DELIVERY_MAX_BYTES)
    throw errors.payloadTooLarge();
  const result = await receiveDelivery(
    createDb(c.env.DB),
    c.req.param('token'),
    body,
    {
      timestamp: c.req.header('x-dinegrid-timestamp'),
      signature: c.req.header('x-dinegrid-signature'),
      deliveryId: c.req.header('x-dinegrid-delivery'),
    },
    c.var.clock.now(),
    c.env,
    auditActor(c, null),
  );
  return result.outcome === 'accepted' && !result.replayed ? created(c, result) : ok(c, result);
});
