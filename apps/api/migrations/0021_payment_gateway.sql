-- Task 4.5: the restaurant's own Razorpay account (keys encrypted) and guests' online
-- payment attempts; a gateway payment is recorded once. New tables and index only.
CREATE TABLE `gateway_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`bill_id` text NOT NULL,
	`provider` text NOT NULL,
	`provider_order_id` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`status` text NOT NULL,
	`guest_session_id` text,
	`provider_payment_id` text,
	`payment_id` text,
	`created_at` integer NOT NULL,
	`hold_until` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bill_id`,`branch_id`,`tenant_id`) REFERENCES `bills`(`id`,`branch_id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payment_id`,`tenant_id`) REFERENCES `payments`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "gateway_orders_status_check" CHECK("status" IN ('created', 'paid', 'unapplied')),
	CONSTRAINT "gateway_orders_provider_check" CHECK("provider" IN ('razorpay')),
	CONSTRAINT "gateway_orders_check" CHECK("amount_minor" >= 100 AND "amount_minor" % 100 = 0
        AND length("provider_order_id") BETWEEN 6 AND 64
        AND ("status" = 'paid') = ("payment_id" IS NOT NULL)
        AND ("status" = 'created') = ("provider_payment_id" IS NULL)
        AND "created_at" >= 0 AND "hold_until" >= "created_at"
        AND "updated_at" >= "created_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `gateway_orders_provider_unique` ON `gateway_orders` (`tenant_id`,`provider_order_id`);--> statement-breakpoint
CREATE INDEX `gateway_orders_bill_idx` ON `gateway_orders` (`tenant_id`,`bill_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `payment_gateway_accounts` (
	`tenant_id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`key_id` text NOT NULL,
	`key_secret_enc` text NOT NULL,
	`key_secret_hint` text NOT NULL,
	`webhook_secret_enc` text,
	`webhook_token` text NOT NULL,
	`enabled` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by_user_id` text NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "payment_gateway_accounts_provider_check" CHECK("provider" IN ('razorpay')),
	CONSTRAINT "payment_gateway_accounts_check" CHECK(length("key_id") BETWEEN 8 AND 64
        AND "key_secret_enc" GLOB 'v1.*' AND length("key_secret_hint") = 4
        AND ("webhook_secret_enc" IS NULL OR "webhook_secret_enc" GLOB 'v1.*')
        AND length("webhook_token") >= 32
        AND "enabled" IN (0, 1) AND "version" >= 1
        AND "updated_at" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payment_gateway_accounts_webhook_unique` ON `payment_gateway_accounts` (`webhook_token`);--> statement-breakpoint
CREATE UNIQUE INDEX `payments_online_reference_unique` ON `payments` (`tenant_id`,`reference`) WHERE "method" = 'online';