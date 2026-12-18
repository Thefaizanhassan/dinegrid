-- Task 3.4: guests call a waiter or ask for the bill from their phone.
-- * assistance_requests is new and starts empty: one row per request, tied to the table's
--   sitting (composite key) and the guest's place; a partial unique index allows one open
--   request of each kind per sitting.
-- * outbox_events is rebuilt (data kept) because its CHECK lists the event and entity types:
--   assistance.requested, assistance.updated and table.updated (the floor view of Task 3.5)
--   are added, and the entity type assistance_request. Nothing references outbox_events, so
--   the plain copy-drop-rename works (the PRAGMA lines are ignored by D1).
CREATE TABLE `assistance_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`table_id` text NOT NULL,
	`dining_session_id` text NOT NULL,
	`guest_session_id` text NOT NULL,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`acknowledged_at` integer,
	`acknowledged_by_user_id` text,
	`closed_at` integer,
	`closed_by_user_id` text,
	`updated_at` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`acknowledged_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`closed_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`dining_session_id`,`table_id`,`branch_id`,`tenant_id`) REFERENCES `dining_sessions`(`id`,`table_id`,`branch_id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`guest_session_id`,`tenant_id`) REFERENCES `guest_sessions`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "assistance_requests_check" CHECK("kind" IN ('call_waiter', 'bill')
        AND "status" IN ('open', 'acknowledged', 'resolved', 'cancelled')
        AND ("acknowledged_at" IS NULL) = ("acknowledged_by_user_id" IS NULL)
        AND ("status" = 'open') <= ("acknowledged_at" IS NULL)
        AND ("status" = 'acknowledged') <= ("acknowledged_at" IS NOT NULL)
        AND ("status" IN ('open', 'acknowledged')) = ("closed_at" IS NULL)
        AND ("closed_by_user_id" IS NULL OR "status" = 'resolved')
        AND ("status" <> 'resolved' OR "closed_by_user_id" IS NOT NULL)
        AND ("acknowledged_at" IS NULL OR "acknowledged_at" >= "created_at")
        AND ("closed_at" IS NULL OR "closed_at" >= "created_at")
        AND "updated_at" >= "created_at"
        AND "version" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `assistance_requests_open_unique` ON `assistance_requests` (`dining_session_id`,`kind`) WHERE "status" IN ('open', 'acknowledged');--> statement-breakpoint
CREATE INDEX `assistance_requests_branch_idx` ON `assistance_requests` (`tenant_id`,`branch_id`,`status`);--> statement-breakpoint
CREATE INDEX `assistance_requests_session_idx` ON `assistance_requests` (`tenant_id`,`dining_session_id`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_outbox_events` (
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
	CONSTRAINT "outbox_events_check" CHECK("type" IN ('order.placed', 'order.confirmed', 'order.rejected', 'order.kitchen_updated', 'dining.guest_joined', 'dining.guest_left', 'dining.guest_updated', 'dining.closed', 'assignment.changed', 'assistance.requested', 'assistance.updated', 'table.updated')
        AND "entity_type" IN ('order', 'dining_session', 'guest_session', 'table', 'assistance_request')
        AND json_valid("data") AND json_type("data") = 'object'
        AND "attempts" >= 0
        AND ("delivered_at" IS NULL OR "failed_at" IS NULL)
        AND ("last_error" IS NULL OR length("last_error") <= 500))
);
--> statement-breakpoint
INSERT INTO `__new_outbox_events`("id", "tenant_id", "branch_id", "dining_session_id", "type", "entity_type", "entity_id", "data", "created_at", "delivered_at", "attempts", "next_attempt_at", "failed_at", "last_error") SELECT "id", "tenant_id", "branch_id", "dining_session_id", "type", "entity_type", "entity_id", "data", "created_at", "delivered_at", "attempts", "next_attempt_at", "failed_at", "last_error" FROM `outbox_events`;--> statement-breakpoint
DROP TABLE `outbox_events`;--> statement-breakpoint
ALTER TABLE `__new_outbox_events` RENAME TO `outbox_events`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `outbox_events_due_idx` ON `outbox_events` (`next_attempt_at`) WHERE "delivered_at" IS NULL AND "failed_at" IS NULL;--> statement-breakpoint
CREATE INDEX `outbox_events_created_idx` ON `outbox_events` (`created_at`);
