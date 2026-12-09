-- Task 2.7: dining sessions (one sitting at a table) and guest sessions (one phone at it).
-- Two new tables only; nothing existing changes.

CREATE TABLE `dining_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`table_id` text NOT NULL,
	`status` text NOT NULL,
	`waiter_membership_id` text,
	`opened_at` integer NOT NULL,
	`last_activity_at` integer NOT NULL,
	`closed_at` integer,
	`close_reason` text,
	`closed_by_user_id` text,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`closed_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`table_id`,`branch_id`,`tenant_id`) REFERENCES `dining_tables`(`id`,`branch_id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`waiter_membership_id`,`tenant_id`) REFERENCES `memberships`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "dining_sessions_status_check" CHECK("status" IN ('open', 'closed')),
	CONSTRAINT "dining_sessions_close_check" CHECK(("status" = 'closed') = ("closed_at" IS NOT NULL)
        AND ("closed_at" IS NULL) = ("close_reason" IS NULL)
        AND ("closed_at" IS NULL OR "closed_at" >= "opened_at")
        AND ("closed_by_user_id" IS NULL OR "close_reason" = 'closed_by_staff')),
	CONSTRAINT "dining_sessions_reason_check" CHECK("close_reason" IS NULL OR "close_reason" IN ('closed_by_staff', 'expired', 'table_archived')),
	CONSTRAINT "dining_sessions_activity_check" CHECK("last_activity_at" >= "opened_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `dining_sessions_open_table_unique` ON `dining_sessions` (`table_id`) WHERE "status" = 'open';--> statement-breakpoint
CREATE INDEX `dining_sessions_branch_idx` ON `dining_sessions` (`tenant_id`,`branch_id`,`status`);--> statement-breakpoint
CREATE INDEX `dining_sessions_table_idx` ON `dining_sessions` (`tenant_id`,`table_id`,`opened_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `dining_sessions_id_tenant_unique` ON `dining_sessions` (`id`,`tenant_id`);--> statement-breakpoint
CREATE TABLE `guest_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`dining_session_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`guest_number` integer NOT NULL,
	`display_name` text,
	`created_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`ended_at` integer,
	`end_reason` text,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`dining_session_id`,`tenant_id`) REFERENCES `dining_sessions`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "guest_sessions_hash_check" CHECK(length("token_hash") = 64),
	CONSTRAINT "guest_sessions_number_check" CHECK("guest_number" >= 1),
	CONSTRAINT "guest_sessions_name_check" CHECK("display_name" IS NULL OR length(trim("display_name")) BETWEEN 1 AND 30),
	CONSTRAINT "guest_sessions_end_check" CHECK(("ended_at" IS NULL) = ("end_reason" IS NULL)
        AND ("ended_at" IS NULL OR "ended_at" >= "created_at")
        AND "last_seen_at" >= "created_at"
        AND "expires_at" > "created_at"),
	CONSTRAINT "guest_sessions_reason_check" CHECK("end_reason" IS NULL OR "end_reason" IN ('left', 'session_closed', 'moved'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `guest_sessions_token_hash_unique` ON `guest_sessions` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `guest_sessions_number_unique` ON `guest_sessions` (`dining_session_id`,`guest_number`);--> statement-breakpoint
CREATE INDEX `guest_sessions_dining_idx` ON `guest_sessions` (`tenant_id`,`dining_session_id`,`ended_at`);