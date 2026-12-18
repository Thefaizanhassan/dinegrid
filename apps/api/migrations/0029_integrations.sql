-- D-216: order aggregator integrations. New tables only, nothing rebuilt.
--
-- integration_providers is platform-wide (Zomato, Swiggy; both off until the Super Admin
-- turns them on). tenant_integrations is one outlet's connection to one provider, requested
-- by the restaurant and decided by the Super Admin; its signing secret is stored encrypted.
-- integration_events (history), integration_deliveries (every signed delivery and its
-- outcome), integration_callbacks (status changes to send back) and
-- integration_item_mappings (platform item reference to a dish) belong to the restaurant.
CREATE TABLE `integration_callbacks` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`integration_id` text NOT NULL,
	`order_id` text NOT NULL,
	`order_status` text NOT NULL,
	`reason` text,
	`state` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	`sent_at` integer,
	`last_error` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`integration_id`,`tenant_id`) REFERENCES `tenant_integrations`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_id`,`tenant_id`) REFERENCES `orders`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "integration_callbacks_status_check" CHECK("order_status" IN ('accepted', 'rejected', 'cancelled')),
	CONSTRAINT "integration_callbacks_state_check" CHECK("state" IN ('pending', 'sent', 'failed')),
	CONSTRAINT "integration_callbacks_check" CHECK(("state" = 'sent') = ("sent_at" IS NOT NULL)
        AND "attempts" >= 0
        AND ("reason" IS NULL OR length("reason") <= 200)
        AND ("last_error" IS NULL OR length("last_error") <= 300))
);
--> statement-breakpoint
CREATE INDEX `integration_callbacks_due_idx` ON `integration_callbacks` (`state`,`next_attempt_at`);--> statement-breakpoint
CREATE INDEX `integration_callbacks_integration_idx` ON `integration_callbacks` (`tenant_id`,`integration_id`,`state`);--> statement-breakpoint
CREATE TABLE `integration_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`integration_id` text NOT NULL,
	`delivery_id` text NOT NULL,
	`event` text,
	`external_order_id` text,
	`outcome` text NOT NULL,
	`error` text,
	`order_id` text,
	`payload` text NOT NULL,
	`attempts` integer NOT NULL,
	`received_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`integration_id`,`tenant_id`) REFERENCES `tenant_integrations`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_id`,`tenant_id`) REFERENCES `orders`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "integration_deliveries_outcome_check" CHECK("outcome" IN ('accepted', 'duplicate', 'rejected')),
	CONSTRAINT "integration_deliveries_check" CHECK(length("delivery_id") BETWEEN 1 AND 64
        AND ("outcome" = 'rejected') = ("error" IS NOT NULL)
        AND ("outcome" = 'rejected' OR "order_id" IS NOT NULL)
        AND ("error" IS NULL OR length("error") <= 300)
        AND length("payload") <= 16384 AND "attempts" >= 1
        AND "updated_at" >= "received_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `integration_deliveries_unique` ON `integration_deliveries` (`integration_id`,`delivery_id`);--> statement-breakpoint
CREATE INDEX `integration_deliveries_recent_idx` ON `integration_deliveries` (`tenant_id`,`integration_id`,`received_at`);--> statement-breakpoint
CREATE TABLE `integration_events` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`integration_id` text NOT NULL,
	`kind` text NOT NULL,
	`note` text,
	`actor_user_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`integration_id`,`tenant_id`) REFERENCES `tenant_integrations`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "integration_events_kind_check" CHECK("kind" IN ('requested', 'approved', 'rejected', 'suspended', 'resumed', 'revoked', 'connected', 'secret_rotated', 'disconnected', 'callback_set')),
	CONSTRAINT "integration_events_note_check" CHECK("note" IS NULL OR length("note") <= 300)
);
--> statement-breakpoint
CREATE INDEX `integration_events_integration_idx` ON `integration_events` (`tenant_id`,`integration_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `integration_item_mappings` (
	`tenant_id` text NOT NULL,
	`integration_id` text NOT NULL,
	`platform_item_ref` text NOT NULL,
	`menu_item_id` text NOT NULL,
	`variant_id` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`integration_id`, `platform_item_ref`),
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`integration_id`,`tenant_id`) REFERENCES `tenant_integrations`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`menu_item_id`,`tenant_id`) REFERENCES `menu_items`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`variant_id`,`tenant_id`) REFERENCES `menu_item_variants`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "integration_item_mappings_ref_check" CHECK(length("platform_item_ref") BETWEEN 1 AND 64)
);
--> statement-breakpoint
CREATE TABLE `integration_providers` (
	`code` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`enabled` integer NOT NULL,
	`note` text,
	`updated_at` integer NOT NULL,
	`updated_by_user_id` text,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "integration_providers_code_check" CHECK("code" IN ('zomato', 'swiggy')),
	CONSTRAINT "integration_providers_check" CHECK(length("name") BETWEEN 1 AND 40 AND "enabled" IN (0, 1)
        AND ("note" IS NULL OR length("note") <= 300))
);
--> statement-breakpoint
CREATE TABLE `tenant_integrations` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`provider` text NOT NULL,
	`external_store_id` text NOT NULL,
	`partner_name` text NOT NULL,
	`status` text NOT NULL,
	`request_note` text,
	`decision_note` text,
	`requested_by_user_id` text NOT NULL,
	`requested_at` integer NOT NULL,
	`decided_by_user_id` text,
	`decided_at` integer,
	`webhook_token` text NOT NULL,
	`secret_enc` text,
	`secret_hint` text,
	`connected_at` integer,
	`callback_url` text,
	`last_event_at` integer,
	`last_order_at` integer,
	`last_error_at` integer,
	`last_error` text,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`provider`) REFERENCES `integration_providers`(`code`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`requested_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`decided_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`branch_id`,`tenant_id`) REFERENCES `branches`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "tenant_integrations_status_check" CHECK("status" IN ('requested', 'approved', 'rejected', 'suspended', 'revoked')),
	CONSTRAINT "tenant_integrations_provider_check" CHECK("provider" IN ('zomato', 'swiggy')),
	CONSTRAINT "tenant_integrations_check" CHECK(length("external_store_id") BETWEEN 1 AND 64
        AND length("partner_name") BETWEEN 2 AND 60
        AND ("request_note" IS NULL OR length("request_note") <= 300)
        AND ("decision_note" IS NULL OR length("decision_note") <= 300)
        AND ("decided_at" IS NULL) = ("decided_by_user_id" IS NULL)
        AND ("status" = 'requested' OR "decided_at" IS NOT NULL)
        AND length("webhook_token") >= 32
        AND ("secret_enc" IS NULL OR "secret_enc" GLOB 'v1.*')
        AND ("secret_enc" IS NULL) = ("secret_hint" IS NULL)
        AND ("secret_enc" IS NULL) = ("connected_at" IS NULL)
        AND ("secret_enc" IS NULL OR "status" IN ('approved', 'suspended'))
        AND ("callback_url" IS NULL OR ("callback_url" GLOB 'https://*' AND length("callback_url") <= 300))
        AND ("last_error_at" IS NULL) = ("last_error" IS NULL)
        AND ("last_error" IS NULL OR length("last_error") <= 300)
        AND "version" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tenant_integrations_id_tenant_unique` ON `tenant_integrations` (`id`,`tenant_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `tenant_integrations_outlet_unique` ON `tenant_integrations` (`tenant_id`,`branch_id`,`provider`);--> statement-breakpoint
CREATE UNIQUE INDEX `tenant_integrations_token_unique` ON `tenant_integrations` (`webhook_token`);--> statement-breakpoint
CREATE INDEX `tenant_integrations_status_idx` ON `tenant_integrations` (`status`,`requested_at`);

--> statement-breakpoint
INSERT INTO `integration_providers` (`code`, `name`, `enabled`, `note`, `updated_at`, `updated_by_user_id`) VALUES
	('zomato', 'Zomato', 0, NULL, 0, NULL),
	('swiggy', 'Swiggy', 0, NULL, 0, NULL);
