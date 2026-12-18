CREATE TABLE `memberships` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`all_branches` integer NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "memberships_role_check" CHECK("role" IN ('owner', 'restaurant_manager', 'branch_manager', 'counter', 'waiter', 'kitchen_manager', 'kitchen_staff', 'accountant')),
	CONSTRAINT "memberships_status_check" CHECK("status" IN ('active', 'disabled')),
	CONSTRAINT "memberships_all_branches_check" CHECK("all_branches" IN (0, 1)),
	CONSTRAINT "memberships_owner_scope_check" CHECK("role" <> 'owner' OR "all_branches" = 1),
	CONSTRAINT "memberships_timestamps_check" CHECK("updated_at" >= "created_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `memberships_tenant_user_unique` ON `memberships` (`tenant_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `memberships_user_idx` ON `memberships` (`user_id`);