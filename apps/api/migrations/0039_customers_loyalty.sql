CREATE TABLE `bill_customers` (
	`bill_id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`customer_id` text NOT NULL,
	`points_per_100` integer NOT NULL,
	`earn_percent` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bill_id`,`tenant_id`) REFERENCES `bills`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`customer_id`,`tenant_id`) REFERENCES `customers`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "bill_customers_check" CHECK("points_per_100" BETWEEN 0 AND 100 AND "earn_percent" BETWEEN 100 AND 1000)
);
--> statement-breakpoint
CREATE INDEX `bill_customers_customer_idx` ON `bill_customers` (`tenant_id`,`customer_id`);--> statement-breakpoint
CREATE TABLE `coupon_redemptions` (
	`bill_id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`coupon_id` text NOT NULL,
	`customer_id` text,
	`discount_minor` integer NOT NULL,
	`created_at` integer NOT NULL,
	`released_at` integer,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bill_id`,`tenant_id`) REFERENCES `bills`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`coupon_id`,`tenant_id`) REFERENCES `coupons`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`customer_id`,`tenant_id`) REFERENCES `customers`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "coupon_redemptions_check" CHECK("discount_minor" >= 1)
);
--> statement-breakpoint
CREATE INDEX `coupon_redemptions_coupon_idx` ON `coupon_redemptions` (`tenant_id`,`coupon_id`,`customer_id`);--> statement-breakpoint
CREATE TABLE `coupons` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`code` text NOT NULL,
	`description` text NOT NULL,
	`kind` text NOT NULL,
	`percent_bps` integer,
	`amount_minor` integer,
	`max_discount_minor` integer,
	`min_subtotal_minor` integer NOT NULL,
	`starts_at` integer,
	`ends_at` integer,
	`total_limit` integer,
	`per_customer_limit` integer,
	`branch_ids` text,
	`show_to_guests` integer NOT NULL,
	`status` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "coupons_kind_check" CHECK("kind" IN ('percent', 'amount')),
	CONSTRAINT "coupons_status_check" CHECK("status" IN ('active', 'archived')),
	CONSTRAINT "coupons_check" CHECK(length("code") BETWEEN 3 AND 20 AND "code" NOT GLOB '*[^A-Z0-9]*'
        AND length("description") BETWEEN 3 AND 120
        AND ("kind" = 'percent') = ("percent_bps" IS NOT NULL)
        AND ("kind" = 'amount') = ("amount_minor" IS NOT NULL)
        AND ("percent_bps" IS NULL OR "percent_bps" BETWEEN 100 AND 10000)
        AND ("amount_minor" IS NULL OR "amount_minor" >= 100)
        AND ("max_discount_minor" IS NULL OR "max_discount_minor" >= 100)
        AND "min_subtotal_minor" >= 0
        AND ("total_limit" IS NULL OR "total_limit" >= 1)
        AND ("per_customer_limit" IS NULL OR "per_customer_limit" >= 1)
        AND ("starts_at" IS NULL OR "ends_at" IS NULL OR "ends_at" > "starts_at")
        AND ("branch_ids" IS NULL OR json_type("branch_ids") = 'array')
        AND "show_to_guests" IN (0, 1) AND "version" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `coupons_tenant_code_unique` ON `coupons` (`tenant_id`,`code`);--> statement-breakpoint
CREATE UNIQUE INDEX `coupons_id_tenant_unique` ON `coupons` (`id`,`tenant_id`);--> statement-breakpoint
CREATE TABLE `loyalty_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`customer_id` text NOT NULL,
	`kind` text NOT NULL,
	`points` integer NOT NULL,
	`balance_after` integer NOT NULL,
	`bill_id` text,
	`reason` text,
	`created_at` integer NOT NULL,
	`created_by_user_id` text,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`customer_id`,`tenant_id`) REFERENCES `customers`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bill_id`,`tenant_id`) REFERENCES `bills`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "loyalty_entries_kind_check" CHECK("kind" IN ('earn', 'reversal', 'redeem', 'returned', 'adjust')),
	CONSTRAINT "loyalty_entries_check" CHECK("points" <> 0
        AND ("kind" = 'adjust') = ("bill_id" IS NULL)
        AND ("kind" = 'adjust') = ("reason" IS NOT NULL)
        AND ("kind" NOT IN ('earn', 'returned') OR "points" > 0)
        AND ("kind" NOT IN ('redeem', 'reversal') OR "points" < 0)
        AND ("reason" IS NULL OR length("reason") BETWEEN 3 AND 200))
);
--> statement-breakpoint
CREATE INDEX `loyalty_entries_customer_idx` ON `loyalty_entries` (`tenant_id`,`customer_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `loyalty_entries_bill_idx` ON `loyalty_entries` (`bill_id`,`kind`);--> statement-breakpoint
CREATE UNIQUE INDEX `loyalty_entries_redeem_unique` ON `loyalty_entries` (`bill_id`,`kind`) WHERE kind IN ('redeem', 'returned');--> statement-breakpoint
CREATE TABLE `loyalty_settings` (
	`tenant_id` text PRIMARY KEY NOT NULL,
	`enabled` integer NOT NULL,
	`points_per_100` integer NOT NULL,
	`point_value_minor` integer NOT NULL,
	`min_redeem_points` integer NOT NULL,
	`max_redeem_bps` integer NOT NULL,
	`tiers` text NOT NULL,
	`version` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by_user_id` text NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "loyalty_settings_check" CHECK("enabled" IN (0, 1) AND "points_per_100" BETWEEN 1 AND 100
        AND "point_value_minor" BETWEEN 1 AND 10000 AND "min_redeem_points" >= 1
        AND "max_redeem_bps" BETWEEN 100 AND 10000 AND "version" >= 1
        AND json_valid("tiers") AND json_type("tiers") = 'array')
);
--> statement-breakpoint
ALTER TABLE `customers` ADD `verified` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `customers` ADD `note` text;--> statement-breakpoint
ALTER TABLE `customers` ADD `marketing_opt_in` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `customers` ADD `marketing_at` integer;--> statement-breakpoint
ALTER TABLE `customers` ADD `points` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `guest_feedback` ADD `food` integer;--> statement-breakpoint
ALTER TABLE `guest_feedback` ADD `service` integer;--> statement-breakpoint
ALTER TABLE `guest_feedback` ADD `ambience` integer;--> statement-breakpoint
ALTER TABLE `guest_feedback` ADD `kind` text;--> statement-breakpoint
ALTER TABLE `guest_feedback` ADD `status` text DEFAULT 'new' NOT NULL;--> statement-breakpoint
ALTER TABLE `guest_feedback` ADD `note` text;--> statement-breakpoint
ALTER TABLE `guest_feedback` ADD `handled_by_user_id` text REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `guest_feedback` ADD `handled_at` integer;--> statement-breakpoint
ALTER TABLE `guest_feedback` ADD `version` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
-- Phase 6 (D-236): the plans that include inventory also include customers, loyalty and coupons.
UPDATE `subscription_plans` SET `features` = json_insert(`features`, '$[#]', 'loyalty')
WHERE `code` IN ('professional', 'enterprise')
  AND NOT EXISTS (SELECT 1 FROM json_each(`features`) WHERE `value` = 'loyalty');
