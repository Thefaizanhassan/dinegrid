CREATE TABLE `invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`all_branches` integer NOT NULL,
	`branch_ids` text NOT NULL,
	`token_hash` text NOT NULL,
	`invited_by_user_id` text NOT NULL,
	`status` text NOT NULL,
	`expires_at` integer NOT NULL,
	`accepted_at` integer,
	`accepted_by_user_id` text,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`invited_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`accepted_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "invitations_email_check" CHECK("email" = lower("email") AND length("email") BETWEEN 3 AND 254 AND "email" LIKE '%_@_%'),
	CONSTRAINT "invitations_role_check" CHECK("role" IN ('owner', 'restaurant_manager', 'branch_manager', 'counter', 'waiter', 'kitchen_manager', 'kitchen_staff', 'accountant') AND "role" <> 'owner'),
	CONSTRAINT "invitations_status_check" CHECK("status" IN ('pending', 'accepted', 'revoked')),
	CONSTRAINT "invitations_scope_check" CHECK("all_branches" IN (0, 1) AND json_valid("branch_ids")
        AND json_type("branch_ids") = 'array'
        AND ("all_branches" = 0) = (json_array_length("branch_ids") > 0)),
	CONSTRAINT "invitations_accepted_check" CHECK(("status" = 'accepted') = ("accepted_at" IS NOT NULL AND "accepted_by_user_id" IS NOT NULL)),
	CONSTRAINT "invitations_revoked_check" CHECK(("status" = 'revoked') = ("revoked_at" IS NOT NULL)),
	CONSTRAINT "invitations_expiry_check" CHECK("expires_at" > "created_at"),
	CONSTRAINT "invitations_timestamps_check" CHECK("updated_at" >= "created_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invitations_token_hash_unique` ON `invitations` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `invitations_pending_email_unique` ON `invitations` (`tenant_id`,`email`) WHERE "status" = 'pending';--> statement-breakpoint
CREATE INDEX `invitations_tenant_status_idx` ON `invitations` (`tenant_id`,`status`);--> statement-breakpoint
CREATE TABLE `membership_branches` (
	`tenant_id` text NOT NULL,
	`membership_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`membership_id`, `branch_id`),
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`membership_id`,`tenant_id`) REFERENCES `memberships`(`id`,`tenant_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`branch_id`,`tenant_id`) REFERENCES `branches`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `membership_branches_branch_idx` ON `membership_branches` (`branch_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `memberships_id_tenant_unique` ON `memberships` (`id`,`tenant_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `branches_id_tenant_unique` ON `branches` (`id`,`tenant_id`);