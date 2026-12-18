-- Staff on duty, automatic waiter assignment and staff notifications (D-210).
-- New tables, plus two branch_settings columns with defaults (no rebuild).
CREATE TABLE `staff_duty` (
	`membership_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`tenant_id` text NOT NULL,
	`since` integer NOT NULL,
	`set_by_user_id` text,
	PRIMARY KEY(`membership_id`, `branch_id`),
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`set_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`membership_id`,`tenant_id`) REFERENCES `memberships`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`branch_id`,`tenant_id`) REFERENCES `branches`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `staff_duty_branch_idx` ON `staff_duty` (`tenant_id`,`branch_id`);--> statement-breakpoint
CREATE TABLE `staff_notification_prefs` (
	`membership_id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`muted` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`membership_id`,`tenant_id`) REFERENCES `memberships`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "staff_notification_prefs_muted_check" CHECK(json_valid("muted") AND json_type("muted") = 'array')
);
--> statement-breakpoint
CREATE TABLE `staff_notifications` (
	`id` text NOT NULL,
	`recipient_membership_id` text NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`kind` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`data` text NOT NULL,
	`created_at` integer NOT NULL,
	`read_at` integer,
	PRIMARY KEY(`recipient_membership_id`, `id`),
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recipient_membership_id`,`tenant_id`) REFERENCES `memberships`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "staff_notifications_check" CHECK("kind" IN ('order.new', 'assistance.requested', 'order.ready', 'table.assigned', 'table.unstaffed')
        AND length("dedupe_key") BETWEEN 1 AND 200
        AND json_valid("data") AND json_type("data") = 'object'
        AND ("read_at" IS NULL OR "read_at" >= "created_at"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staff_notifications_dedupe_unique` ON `staff_notifications` (`recipient_membership_id`,`dedupe_key`);--> statement-breakpoint
CREATE INDEX `staff_notifications_unread_idx` ON `staff_notifications` (`tenant_id`,`recipient_membership_id`,`read_at`);--> statement-breakpoint
CREATE INDEX `staff_notifications_created_idx` ON `staff_notifications` (`created_at`);--> statement-breakpoint
ALTER TABLE `branch_settings` ADD `auto_assign_waiters` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `branch_settings` ADD `staff_alerts` text DEFAULT 'assigned' NOT NULL;