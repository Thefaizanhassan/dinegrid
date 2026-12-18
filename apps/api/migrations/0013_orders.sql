-- Task 2.9: guest orders.
-- orders (priced by the server, numbered per outlet), order_items and order_item_addons
-- (snapshots of names, prices and GST rates), idempotency_keys (Idempotency-Key header).
-- dining_sessions gets a unique index that orders' composite foreign key refers to.
CREATE UNIQUE INDEX `dining_sessions_scope_unique` ON `dining_sessions` (`id`,`table_id`,`branch_id`,`tenant_id`);
--> statement-breakpoint
CREATE TABLE `orders` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`table_id` text NOT NULL,
	`dining_session_id` text NOT NULL,
	`guest_session_id` text NOT NULL,
	`number` integer NOT NULL,
	`status` text NOT NULL,
	`guest_number` integer NOT NULL,
	`guest_name` text,
	`note` text,
	`subtotal_minor` integer NOT NULL,
	`tax_minor` integer NOT NULL,
	`total_minor` integer NOT NULL,
	`tax_inclusive` integer NOT NULL,
	`placed_at` integer NOT NULL,
	`decided_at` integer,
	`decided_by_user_id` text,
	`reject_reason` text,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`decided_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`dining_session_id`,`table_id`,`branch_id`,`tenant_id`) REFERENCES `dining_sessions`(`id`,`table_id`,`branch_id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`guest_session_id`,`tenant_id`) REFERENCES `guest_sessions`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "orders_status_check" CHECK("status" IN ('placed', 'confirmed', 'rejected')),
	CONSTRAINT "orders_number_check" CHECK("number" >= 1 AND "guest_number" >= 1),
	CONSTRAINT "orders_amounts_check" CHECK("subtotal_minor" >= 0 AND "tax_minor" >= 0
        AND "tax_inclusive" IN (0, 1)
        AND "total_minor" = "subtotal_minor"
          + CASE WHEN "tax_inclusive" = 1 THEN 0 ELSE "tax_minor" END
        AND ("tax_inclusive" = 0 OR "tax_minor" <= "subtotal_minor")),
	CONSTRAINT "orders_decision_check" CHECK(("status" = 'placed') = ("decided_at" IS NULL)
        AND ("decided_at" IS NULL OR "decided_at" >= "placed_at")
        AND ("decided_at" IS NULL) = ("decided_by_user_id" IS NULL)
        AND ("status" = 'rejected') = ("reject_reason" IS NOT NULL)),
	CONSTRAINT "orders_text_check" CHECK(("note" IS NULL OR length("note") BETWEEN 1 AND 200)
        AND ("reject_reason" IS NULL
          OR length("reject_reason") BETWEEN 1 AND 200)),
	CONSTRAINT "orders_version_check" CHECK("version" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `orders_branch_number_unique` ON `orders` (`branch_id`,`number`);
--> statement-breakpoint
CREATE UNIQUE INDEX `orders_id_tenant_unique` ON `orders` (`id`,`tenant_id`);
--> statement-breakpoint
CREATE INDEX `orders_branch_status_idx` ON `orders` (`tenant_id`,`branch_id`,`status`,`placed_at`);
--> statement-breakpoint
CREATE INDEX `orders_dining_idx` ON `orders` (`tenant_id`,`dining_session_id`,`placed_at`);
--> statement-breakpoint
CREATE INDEX `orders_tenant_placed_idx` ON `orders` (`tenant_id`,`placed_at`);
--> statement-breakpoint
CREATE TABLE `order_items` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`order_id` text NOT NULL,
	`line_number` integer NOT NULL,
	`menu_item_id` text NOT NULL,
	`variant_id` text NOT NULL,
	`item_name` text NOT NULL,
	`variant_name` text NOT NULL,
	`food_type` text NOT NULL,
	`quantity` integer NOT NULL,
	`unit_price_minor` integer NOT NULL,
	`tax_rate_bps` integer NOT NULL,
	`subtotal_minor` integer NOT NULL,
	`tax_minor` integer NOT NULL,
	`total_minor` integer NOT NULL,
	`note` text,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_id`,`tenant_id`) REFERENCES `orders`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`menu_item_id`,`tenant_id`) REFERENCES `menu_items`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`variant_id`,`tenant_id`) REFERENCES `menu_item_variants`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "order_items_food_type_check" CHECK("food_type" IN ('veg', 'non_veg', 'egg')),
	CONSTRAINT "order_items_amounts_check" CHECK("line_number" >= 1
        AND "quantity" BETWEEN 1 AND 20
        AND "unit_price_minor" >= 0 AND "tax_rate_bps" >= 0 AND "tax_minor" >= 0
        AND "subtotal_minor" = "unit_price_minor" * "quantity"
        AND "total_minor" IN ("subtotal_minor", "subtotal_minor" + "tax_minor")),
	CONSTRAINT "order_items_text_check" CHECK(length("item_name") >= 1 AND length("variant_name") >= 1
        AND ("note" IS NULL OR length("note") BETWEEN 1 AND 100))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `order_items_line_unique` ON `order_items` (`order_id`,`line_number`);
--> statement-breakpoint
CREATE UNIQUE INDEX `order_items_id_tenant_unique` ON `order_items` (`id`,`tenant_id`);
--> statement-breakpoint
CREATE INDEX `order_items_item_idx` ON `order_items` (`tenant_id`,`menu_item_id`);
--> statement-breakpoint
CREATE TABLE `order_item_addons` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`order_item_id` text NOT NULL,
	`option_id` text NOT NULL,
	`group_name` text NOT NULL,
	`option_name` text NOT NULL,
	`price_minor` integer NOT NULL,
	`food_type` text NOT NULL,
	`sort_order` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_item_id`,`tenant_id`) REFERENCES `order_items`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`option_id`,`tenant_id`) REFERENCES `addon_options`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "order_item_addons_food_type_check" CHECK("food_type" IN ('veg', 'non_veg', 'egg')),
	CONSTRAINT "order_item_addons_check" CHECK("price_minor" >= 0 AND "sort_order" >= 0
        AND length("group_name") >= 1 AND length("option_name") >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `order_item_addons_option_unique` ON `order_item_addons` (`order_item_id`,`option_id`);
--> statement-breakpoint
CREATE TABLE `idempotency_keys` (
	`tenant_id` text NOT NULL,
	`scope` text NOT NULL,
	`key` text NOT NULL,
	`request_hash` text NOT NULL,
	`result_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	PRIMARY KEY(`scope`, `key`),
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "idempotency_keys_check" CHECK(length("request_hash") = 64 AND length("key") BETWEEN 16 AND 64
        AND "expires_at" > "created_at")
);
--> statement-breakpoint
CREATE INDEX `idempotency_keys_expiry_idx` ON `idempotency_keys` (`expires_at`);
