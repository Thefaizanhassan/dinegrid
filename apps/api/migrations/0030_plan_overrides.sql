-- D-217: a restaurant's own price per plan and billing period (append-only history),
-- its own plan limits, and requests for a higher plan. New tables only.
CREATE TABLE `plan_change_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`plan_id` text NOT NULL,
	`from_plan_id` text NOT NULL,
	`billing_period` text NOT NULL,
	`status` text NOT NULL,
	`note` text,
	`decision_note` text,
	`requested_by_user_id` text NOT NULL,
	`requested_at` integer NOT NULL,
	`decided_by_user_id` text,
	`decided_at` integer,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`plan_id`) REFERENCES `subscription_plans`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`from_plan_id`) REFERENCES `subscription_plans`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`requested_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`decided_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "plan_change_requests_period_check" CHECK("billing_period" IN ('monthly', 'quarterly', 'yearly')),
	CONSTRAINT "plan_change_requests_status_check" CHECK("status" IN ('pending', 'completed', 'declined', 'cancelled')),
	CONSTRAINT "plan_change_requests_check" CHECK(("note" IS NULL OR length("note") <= 500)
        AND ("decision_note" IS NULL OR length("decision_note") <= 500)
        AND (("status" = 'pending') = ("decided_at" IS NULL)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `plan_change_requests_pending_unique` ON `plan_change_requests` (`tenant_id`) WHERE "status" = 'pending';--> statement-breakpoint
CREATE INDEX `plan_change_requests_tenant_idx` ON `plan_change_requests` (`tenant_id`,`requested_at`);--> statement-breakpoint
CREATE TABLE `subscription_limit_overrides` (
	`tenant_id` text NOT NULL,
	`limit_code` text NOT NULL,
	`value` integer,
	`reason` text NOT NULL,
	`updated_by_user_id` text,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`tenant_id`, `limit_code`),
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "subscription_limit_overrides_code_check" CHECK("limit_code" IN ('maxBranches', 'maxStaff', 'maxTables', 'maxMonthlyOrders', 'maxStorageMb')),
	CONSTRAINT "subscription_limit_overrides_check" CHECK(("value" IS NULL OR "value" >= 1)
        AND length(trim("reason")) BETWEEN 1 AND 500)
);
--> statement-breakpoint
CREATE TABLE `subscription_price_overrides` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`plan_id` text NOT NULL,
	`billing_period` text NOT NULL,
	`kind` text NOT NULL,
	`value` integer,
	`currency` text NOT NULL,
	`effective_from` integer NOT NULL,
	`reason` text NOT NULL,
	`created_by_user_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`plan_id`) REFERENCES `subscription_plans`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "subscription_price_overrides_period_check" CHECK("billing_period" IN ('monthly', 'quarterly', 'yearly')),
	CONSTRAINT "subscription_price_overrides_kind_check" CHECK("kind" IN ('standard', 'custom', 'discount_percent', 'discount_amount', 'increase_percent', 'increase_amount')),
	CONSTRAINT "subscription_price_overrides_value_check" CHECK(("kind" = 'standard' AND "value" IS NULL)
        OR ("kind" = 'custom' AND "value" >= 0)
        OR ("kind" = 'discount_percent' AND "value" BETWEEN 1 AND 10000)
        OR ("kind" = 'increase_percent' AND "value" BETWEEN 1 AND 100000)
        OR ("kind" IN ('discount_amount', 'increase_amount') AND "value" >= 1)),
	CONSTRAINT "subscription_price_overrides_check" CHECK("currency" = 'INR' AND length(trim("reason")) BETWEEN 1 AND 500)
);
--> statement-breakpoint
CREATE INDEX `subscription_price_overrides_tenant_idx` ON `subscription_price_overrides` (`tenant_id`,`plan_id`,`billing_period`,`effective_from`);