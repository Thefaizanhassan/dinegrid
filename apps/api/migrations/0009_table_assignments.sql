CREATE TABLE `table_assignments` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`table_id` text NOT NULL,
	`waiter_membership_id` text NOT NULL,
	`assigned_by_user_id` text,
	`handover_from_id` text,
	`note` text,
	`assigned_at` integer NOT NULL,
	`released_at` integer,
	`released_by_user_id` text,
	`release_reason` text,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assigned_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`released_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`table_id`,`branch_id`,`tenant_id`) REFERENCES `dining_tables`(`id`,`branch_id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`waiter_membership_id`,`tenant_id`) REFERENCES `memberships`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`handover_from_id`,`tenant_id`) REFERENCES `table_assignments`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "table_assignments_note_check" CHECK("note" IS NULL OR length(trim("note")) BETWEEN 1 AND 200),
	CONSTRAINT "table_assignments_release_check" CHECK(("released_at" IS NULL) = ("release_reason" IS NULL)
        AND ("released_at" IS NULL OR "released_at" >= "assigned_at")
        AND ("released_at" IS NOT NULL OR "released_by_user_id" IS NULL)),
	CONSTRAINT "table_assignments_reason_check" CHECK("release_reason" IS NULL OR "release_reason" IN ('handover', 'unassigned', 'staff_changed', 'table_archived')),
	CONSTRAINT "table_assignments_handover_check" CHECK("handover_from_id" IS NULL OR "handover_from_id" <> "id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `table_assignments_active_table_unique` ON `table_assignments` (`table_id`) WHERE "released_at" IS NULL;--> statement-breakpoint
CREATE INDEX `table_assignments_waiter_idx` ON `table_assignments` (`tenant_id`,`waiter_membership_id`,`released_at`);--> statement-breakpoint
CREATE INDEX `table_assignments_branch_idx` ON `table_assignments` (`tenant_id`,`branch_id`,`released_at`);--> statement-breakpoint
CREATE INDEX `table_assignments_table_idx` ON `table_assignments` (`tenant_id`,`table_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `table_assignments_id_tenant_unique` ON `table_assignments` (`id`,`tenant_id`);