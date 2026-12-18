import { createApp } from './app';
import { log } from './lib/log';
import { sweep } from './modules/realtime/delivery';

// Durable Object classes must be exported by the Worker's main module (wrangler.jsonc).
export { BranchHub, DiningSessionHub } from './modules/realtime/hubs';

const app = createApp();

export default {
  fetch: app.fetch,
  // The minute Cron Trigger: outbox events not yet delivered, and clean-up (Task 3.1).
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(
      sweep(env, controller.scheduledTime).catch((error: unknown) => {
        log('error', 'Outbox sweep failed', { error });
      }),
    );
  },
} satisfies ExportedHandler<Env>;
