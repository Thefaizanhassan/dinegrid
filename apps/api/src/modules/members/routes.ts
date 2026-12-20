import {
  INVITATION_TTL_DAYS,
  inviteMemberSchema,
  ROLE_LABELS,
  updateMemberSchema,
  type InvitationCreatedDto,
} from '@dinegrid/shared';
import type { Context } from 'hono';
import { Hono } from 'hono';
import type { AppEnv } from '../../env';
import { invitationEmail, sendEmail } from '../../lib/email';
import * as rateLimit from '../../lib/rate-limit';
import { created, ok } from '../../lib/response';
import { readJson } from '../../lib/validation';
import { requireAuth } from '../../middleware/auth';
import { requirePermission } from '../../middleware/permissions';
import { requireTenant, tenantContext, tenantDb } from '../../middleware/tenant';
import { auditActor } from '../audit/service';
import { linkBase } from '../auth/routes';
import * as service from './service';

/**
 * Where the accept page lives. The token goes in the URL fragment, which browsers never send
 * to servers, so it stays out of access logs and Referer headers.
 */
function acceptUrl(c: Context<AppEnv>, token: string) {
  return `${linkBase(c)}/accept-invite#token=${token}`;
}

/** `/api/v1/tenant/members`: the active restaurant's staff and invitations. */
export const memberRoutes = new Hono<AppEnv>()
  .use('*', tenantContext())

  .get('/', requirePermission('staff.view'), async (c) => {
    const members = await service.listMembers(tenantDb(c), requireTenant(c));
    return ok(c, { members });
  })

  .get('/invitations', requirePermission('staff.view'), async (c) => {
    const invitations = await service.listInvitations(
      tenantDb(c),
      requireTenant(c),
      c.var.clock.now(),
    );
    return ok(c, { invitations });
  })

  .post('/invitations', requirePermission('staff.manage'), async (c) => {
    const now = c.var.clock.now();
    const ctx = requireTenant(c);
    await rateLimit.enforce(
      c.env.DB,
      `invite:tenant:${ctx.tenant.id}`,
      service.INVITE_TENANT_RULE,
      now,
    );
    const input = await readJson(c, inviteMemberSchema);
    const { invitation, token } = await service.inviteMember(
      tenantDb(c),
      ctx,
      { ...auditActor(c), userId: requireAuth(c).user.id },
      input,
      now,
    );
    // Shown once: only the token's hash is stored.
    const url = acceptUrl(c, token);
    const emailed = invitation.email
      ? await sendEmail(c.env, {
          kind: 'staff_invitation',
          to: invitation.email,
          ...invitationEmail({
            name: invitation.name,
            restaurantName: ctx.tenant.name,
            roleLabel: ROLE_LABELS[invitation.role],
            url,
            days: INVITATION_TTL_DAYS,
          }),
        })
      : null;
    c.header('Cache-Control', 'no-store');
    const body: InvitationCreatedDto = {
      invitation: service.toInvitationDto(invitation, now),
      acceptUrl: url,
      emailed,
    };
    return created(c, body);
  })

  .post('/invitations/:invitationId/revoke', requirePermission('staff.manage'), async (c) => {
    await service.revokeInvitation(
      tenantDb(c),
      requireTenant(c),
      c.req.param('invitationId'),
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { revoked: true });
  })

  .patch('/:membershipId', requirePermission('staff.manage'), async (c) => {
    const input = await readJson(c, updateMemberSchema);
    const member = await service.updateMember(
      tenantDb(c),
      requireTenant(c),
      c.req.param('membershipId'),
      input,
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { member });
  })

  .post('/:membershipId/disable', requirePermission('staff.manage'), async (c) => {
    const member = await service.setMemberStatus(
      tenantDb(c),
      requireTenant(c),
      c.req.param('membershipId'),
      'disabled',
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { member });
  })

  .post('/:membershipId/enable', requirePermission('staff.manage'), async (c) => {
    const member = await service.setMemberStatus(
      tenantDb(c),
      requireTenant(c),
      c.req.param('membershipId'),
      'active',
      c.var.clock.now(),
      auditActor(c),
    );
    return ok(c, { member });
  });
