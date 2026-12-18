-- Task 3.1: the transactional outbox. Changes that screens must hear about (orders,
-- guests joining or leaving, tables closed, waiter assignments) write an event row in
-- the same batch; the Worker pushes it to the live hubs and the minute sweep retries.
CREATE TABLE `outbox_events` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`dining_session_id` text,
	`type` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`data` text NOT NULL,
	`created_at` integer NOT NULL,
	`delivered_at` integer,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	`failed_at` integer,
	`last_error` text,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "outbox_events_check" CHECK("type" IN ('order.placed', 'order.confirmed', 'order.rejected', 'dining.guest_joined', 'dining.guest_left', 'dining.guest_updated', 'dining.closed', 'assignment.changed')
        AND "entity_type" IN ('order', 'dining_session', 'guest_session', 'table')
        AND json_valid("data") AND json_type("data") = 'object'
        AND "attempts" >= 0
        AND ("delivered_at" IS NULL OR "failed_at" IS NULL)
        AND ("last_error" IS NULL OR length("last_error") <= 500))
);
--> statement-breakpoint
CREATE INDEX `outbox_events_due_idx` ON `outbox_events` (`next_attempt_at`) WHERE "delivered_at" IS NULL AND "failed_at" IS NULL;--> statement-breakpoint
CREATE INDEX `outbox_events_created_idx` ON `outbox_events` (`created_at`);