import {
  FEEDBACK_KINDS,
  FEEDBACK_STATUSES,
  submitFeedbackSchema,
  updateFeedbackSchema,
  updateReviewSettingsSchema,
} from '@dinegrid/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { createDb } from '../../db/client';
import type { AppEnv } from '../../env';
import { created, ok } from '../../lib/response';
import { parseWith, readJson } from '../../lib/validation';
import { requireAuth } from '../../middleware/auth';
import { requirePermission } from '../../middleware/permissions';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import { sessionMeta } from '../auth/routes';
import { readGuestCookie } from '../dining/cookie';
import * as service from './service';

const feedbackQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: z.coerce.number().int().min(0).optional(),
  branchId: z.uuid().optional(),
  kind: z.enum(FEEDBACK_KINDS).optional(),
  status: z.enum(FEEDBACK_STATUSES).optional(),
});

/** Staff: the section's settings and the feedback, mounted at `/api/v1/tenant` (D-228). */
export const reviewRoutes = new Hono<AppEnv>()
  .use('/review-settings', tenantContext())
  .use('/feedback', tenantContext())
  .use('/feedback/*', tenantContext())

  // Anyone in the restaurant may read the settings; changing them is a profile change.
  .get('/review-settings', async (c) => {
    c.header('Cache-Control', 'no-store');
    return ok(c, { settings: await service.settingsOf(tenantDb(c)) });
  })
  .put('/review-settings', requirePermission('tenant.profile.manage'), async (c) => {
    const input = await readJson(c, updateReviewSettingsSchema);
    const settings = await service.saveSettings(
      tenantDb(c),
      { ...auditActor(c), userId: requireAuth(c).user.id },
      input,
      c.var.clock.now(),
    );
    return ok(c, { settings });
  })

  .get('/feedback', requirePermission('feedback.view'), async (c) => {
    const query = parseWith(feedbackQuerySchema, c.req.query());
    const feedback = await service.listFeedback(tenantDb(c), requireTenant(c), query);
    c.header('Cache-Control', 'no-store');
    return ok(c, { feedback });
  })
  .get('/feedback/summary', requirePermission('feedback.view'), async (c) => {
    const summary = await service.feedbackSummary(tenantDb(c), requireTenant(c), c.var.clock.now());
    c.header('Cache-Control', 'no-store');
    return ok(c, { summary });
  })
  .patch('/feedback/:id', requirePermission('feedback.manage'), async (c) => {
    const input = await readJson(c, updateFeedbackSchema);
    const feedback = await service.updateFeedback(
      tenantDb(c),
      requireTenant(c),
      { ...auditActor(c), userId: requireAuth(c).user.id },
      c.req.param('id'),
      input,
      c.var.clock.now(),
    );
    return ok(c, { feedback });
  });

/** Guests: the after-service section and sending feedback, at `/api/v1/guest` (D-228). */
export const guestReviewRoutes = new Hono<AppEnv>()
  .get('/after-service', async (c) => {
    const result = await service.afterService(
      createDb(c.env.DB),
      readGuestCookie(c),
      c.var.clock.now(),
    );
    c.header('Cache-Control', 'no-store');
    return ok(c, result);
  })
  .post('/feedback', async (c) => {
    const input = await readJson(c, submitFeedbackSchema);
    const result = await service.submitFeedback(
      {
        db: createDb(c.env.DB),
        d1: c.env.DB,
        now: c.var.clock.now(),
        ip: sessionMeta(c).ip ?? 'unknown',
      },
      readGuestCookie(c),
      input,
    );
    c.header('Cache-Control', 'no-store');
    return created(c, result);
  });
