CREATE TABLE `subscription_plans` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`currency` text NOT NULL,
	`price_monthly_minor` integer NOT NULL,
	`price_quarterly_minor` integer NOT NULL,
	`price_yearly_minor` integer NOT NULL,
	`max_branches` integer,
	`max_staff` integer,
	`max_tables` integer,
	`max_monthly_orders` integer,
	`max_storage_mb` integer,
	`features` text NOT NULL,
	`is_public` integer NOT NULL,
	`is_placeholder` integer NOT NULL,
	`sort_order` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "subscription_plans_code_check" CHECK("code" IN ('starter', 'professional', 'enterprise')),
	CONSTRAINT "subscription_plans_name_check" CHECK(length(trim("name")) BETWEEN 1 AND 60),
	CONSTRAINT "subscription_plans_description_check" CHECK(length("description") <= 500),
	CONSTRAINT "subscription_plans_currency_check" CHECK("currency" = 'INR'),
	CONSTRAINT "subscription_plans_prices_check" CHECK("price_monthly_minor" >= 0 AND "price_quarterly_minor" >= 0 AND "price_yearly_minor" >= 0),
	CONSTRAINT "subscription_plans_limits_check" CHECK(("max_branches" IS NULL OR "max_branches" >= 1) AND ("max_staff" IS NULL OR "max_staff" >= 1) AND ("max_tables" IS NULL OR "max_tables" >= 1)
        AND ("max_monthly_orders" IS NULL OR "max_monthly_orders" >= 1) AND ("max_storage_mb" IS NULL OR "max_storage_mb" >= 1)),
	CONSTRAINT "subscription_plans_features_check" CHECK(json_valid("features") AND json_type("features") = 'array'),
	CONSTRAINT "subscription_plans_flags_check" CHECK("is_public" IN (0, 1) AND "is_placeholder" IN (0, 1)),
	CONSTRAINT "subscription_plans_timestamps_check" CHECK("updated_at" >= "created_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscription_plans_code_unique` ON `subscription_plans` (`code`);--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`plan_id` text NOT NULL,
	`status` text NOT NULL,
	`billing_period` text,
	`trial_ends_at` integer,
	`current_period_end` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`plan_id`) REFERENCES `subscription_plans`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "subscriptions_status_check" CHECK("status" IN ('trialing', 'active')),
	CONSTRAINT "subscriptions_billing_period_check" CHECK("billing_period" IS NULL OR "billing_period" IN ('monthly', 'quarterly', 'yearly')),
	CONSTRAINT "subscriptions_dates_check" CHECK(("status" = 'trialing' AND "trial_ends_at" IS NOT NULL)
        OR ("status" = 'active' AND "current_period_end" IS NOT NULL AND "billing_period" IS NOT NULL)),
	CONSTRAINT "subscriptions_timestamps_check" CHECK("updated_at" >= "created_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscriptions_tenant_unique` ON `subscriptions` (`tenant_id`);--> statement-breakpoint
CREATE TABLE `batch_assertions` (
	`name` text NOT NULL,
	CONSTRAINT "batch_assertions_never" CHECK(0)
);
--> statement-breakpoint
-- Seed: the three plans. PRICES AND LIMITS ARE PLACEHOLDERS (is_placeholder = 1) until the
-- owner supplies real ones; the Super Admin edits them in the console (Task 1.10).
INSERT INTO `subscription_plans` (`id`, `code`, `name`, `description`, `currency`, `price_monthly_minor`, `price_quarterly_minor`, `price_yearly_minor`, `max_branches`, `max_staff`, `max_tables`, `max_monthly_orders`, `max_storage_mb`, `features`, `is_public`, `is_placeholder`, `sort_order`, `created_at`, `updated_at`) VALUES
('01a25819-9000-7000-8000-000000000001', 'starter', 'Starter', 'For a single outlet getting started with QR ordering.', 'INR', 99900, 269700, 999000, 1, 10, 20, 3000, 1024, '["qr_ordering","waiter_app","kitchen_display"]', 1, 1, 10, 1796774400000, 1796774400000),
('01a25819-9000-7000-8000-000000000002', 'professional', 'Professional', 'For growing restaurants with a few outlets.', 'INR', 249900, 674700, 2499000, 3, 40, 60, 15000, 5120, '["qr_ordering","waiter_app","kitchen_display","online_payments","inventory","advanced_reports","whatsapp_notifications"]', 1, 1, 20, 1796774400000, 1796774400000),
('01a25819-9000-7000-8000-000000000003', 'enterprise', 'Enterprise', 'For chains: unlimited outlets and staff.', 'INR', 599900, 1619700, 5999000, NULL, NULL, NULL, NULL, 51200, '["qr_ordering","waiter_app","kitchen_display","online_payments","inventory","advanced_reports","multi_branch_reports","whatsapp_notifications","api_access","custom_domain","priority_support"]', 1, 1, 30, 1796774400000, 1796774400000);
