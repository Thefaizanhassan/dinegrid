import { adminLegalRoutes, legalRoutes } from './modules/legal/routes';
import { adminSocialRoutes, socialRoutes } from './modules/social/routes';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { AppEnv } from './env';
import type { OtpSender } from './lib/otp';
import type { GatewayFactory } from './lib/payments/gateway';
import { systemClock, type Clock } from './lib/time';
import { sessionMiddleware } from './middleware/auth';
import { csrfMiddleware } from './middleware/csrf';
import { deliverEventsMiddleware } from './middleware/deliver-events';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { requestIdMiddleware } from './middleware/request-id';
import { authRoutes } from './modules/auth/routes';
import { branchRoutes } from './modules/branches/routes';
import { diningRoutes, guestSessionRoutes } from './modules/dining/routes';
import { guestAppRoutes } from './modules/guest/routes';
import { healthRoutes } from './modules/health/routes';
import { invitationRoutes } from './modules/invitations/routes';
import { memberRoutes } from './modules/members/routes';
import { registrationRoutes } from './modules/registration/routes';
import { mediaRoutes } from './modules/media/routes';
import { menuRoutes } from './modules/menu/routes';
import { guestOrderRoutes, orderRoutes } from './modules/orders/routes';
import { assistanceRoutes, guestAssistanceRoutes } from './modules/assistance/routes';
import { billingRoutes } from './modules/billing/routes';
import { floorRoutes } from './modules/floor/routes';
import { gatewayRoutes, guestPaymentRoutes, webhookRoutes } from './modules/gateway/routes';
import { crmRoutes } from './modules/crm/routes';
import { attendanceRoutes } from './modules/attendance/routes';
import { reportRoutes } from './modules/reports/routes';
import { guestOfferRoutes, loyaltyRoutes } from './modules/loyalty/routes';
import { guestReviewRoutes, reviewRoutes } from './modules/reviews/routes';
import { insightsRoutes } from './modules/insights/routes';
import { refundRoutes } from './modules/refunds/routes';
import { inventoryRoutes } from './modules/inventory/routes';
import { kitchenRoutes } from './modules/kitchen/routes';
import { purchasingRoutes } from './modules/purchasing/routes';
import { planRoutes } from './modules/plans/routes';
import { profileRoutes } from './modules/profile/routes';
import { designRoutes } from './modules/designs/routes';
import { assignmentRoutes } from './modules/assignments/routes';
import { staffRoutes } from './modules/staff/routes';
import {
  adminIntegrationRoutes,
  integrationRoutes,
  orderWebhookRoutes,
} from './modules/integrations/routes';
import { platformRoutes } from './modules/platform/routes';
import { publicRoutes } from './modules/public/routes';
import { realtimeRoutes } from './modules/realtime/routes';
import { tableRoutes } from './modules/tables/routes';
import { tenantRoutes } from './modules/tenant/routes';

export type AppOptions = {
  /** Source of "now". Tests pass a manual clock to exercise expiry. */
  clock?: Clock;
  /** Who sends one-time codes, instead of `OTP_PROVIDER`. Tests pass a recording sender. */
  otpSender?: OtpSender | null;
  /** The payment gateway, instead of Razorpay over the network. Tests pass a fake. */
  paymentGateway?: GatewayFactory;
};

/**
 * Builds the HTTP application: global middleware, then route modules under /api/v1,
 * then the shared 404 and error handlers (all responses use the API envelope).
 *
 * Middleware order matters: request id first (so every log and error carries it), then
 * the clock, the CSRF guard (before any state is read or changed) and the session.
 */
export function createApp(options: AppOptions = {}) {
  const clock = options.clock ?? systemClock;
  const app = new Hono<AppEnv>();

  app.use('*', requestIdMiddleware);
  app.use(
    '*',
    createMiddleware<AppEnv>(async (c, next) => {
      c.set('clock', clock);
      c.set('otpSenderOverride', options.otpSender);
      c.set('gatewayFactoryOverride', options.paymentGateway);
      await next();
    }),
  );
  app.use('/api/*', csrfMiddleware);
  app.use('/api/*', sessionMiddleware);
  // After a successful change: push its outbox events to the live hubs (Task 3.1).
  app.use('/api/*', deliverEventsMiddleware);

  app.route('/api/v1/health', healthRoutes);
  app.route('/api/v1/auth', authRoutes);
  app.route('/api/v1/registration', registrationRoutes);
  app.route('/api/v1/tenant/branches', branchRoutes);
  app.route('/api/v1/tenant/members', memberRoutes);
  app.route('/api/v1/invitations', invitationRoutes);
  app.route('/api/v1/tenant/profile', profileRoutes);
  app.route('/api/v1/tenant/designs', designRoutes);
  app.route('/api/v1/tenant', tableRoutes);
  app.route('/api/v1/tenant', assignmentRoutes);
  app.route('/api/v1/tenant', staffRoutes);
  app.route('/api/v1/tenant', menuRoutes);
  app.route('/api/v1/tenant', diningRoutes);
  app.route('/api/v1/tenant', orderRoutes);
  app.route('/api/v1/tenant', kitchenRoutes);
  app.route('/api/v1/tenant', assistanceRoutes);
  app.route('/api/v1/tenant', floorRoutes);
  app.route('/api/v1/tenant', billingRoutes);
  app.route('/api/v1/tenant', gatewayRoutes);
  app.route('/api/v1/tenant', integrationRoutes);
  app.route('/api/v1/tenant', refundRoutes);
  app.route('/api/v1/tenant', inventoryRoutes);
  app.route('/api/v1/tenant', purchasingRoutes);
  app.route('/api/v1/tenant', insightsRoutes);
  app.route('/api/v1/tenant', reviewRoutes);
  app.route('/api/v1/tenant', crmRoutes);
  app.route('/api/v1/tenant', loyaltyRoutes);
  app.route('/api/v1/tenant', attendanceRoutes);
  app.route('/api/v1/tenant', reportRoutes);
  app.route('/api/v1/tenant', tenantRoutes);
  app.route('/api/v1/platform', adminIntegrationRoutes);
  app.route('/api/v1/platform', adminLegalRoutes);
  app.route('/api/v1/platform', adminSocialRoutes);
  app.route('/api/v1/legal', legalRoutes);
  app.route('/api/v1/social-links', socialRoutes);
  app.route('/api/v1/platform', platformRoutes);
  app.route('/api/v1/plans', planRoutes);
  app.route('/api/v1/media', mediaRoutes);
  app.route('/api/v1/public', publicRoutes);
  app.route('/api/v1/guest', guestSessionRoutes);
  app.route('/api/v1/guest', guestOrderRoutes);
  app.route('/api/v1/guest', guestAssistanceRoutes);
  app.route('/api/v1/guest', guestPaymentRoutes);
  app.route('/api/v1/guest', guestReviewRoutes);
  app.route('/api/v1/guest', guestOfferRoutes);
  app.route('/api/v1/webhooks', webhookRoutes);
  app.route('/api/v1/webhooks', orderWebhookRoutes);
  app.route('/api/v1/realtime', realtimeRoutes);
  // A table's QR address: the guest app's page (wrangler.jsonc runs the Worker first for /t/*).
  app.route('/t', guestAppRoutes);

  app.notFound(notFoundHandler);
  app.onError(errorHandler);

  return app;
}
