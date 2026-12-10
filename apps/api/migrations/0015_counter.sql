-- Task 3.2: counter verification.
--
-- New table branch_settings (per-outlet settings; first: whether phone orders wait for
-- staff confirmation or are confirmed automatically).
--
-- orders gets auto_confirmed and a wider orders_decision_check (an automatically
-- confirmed order is decided when placed, by nobody). SQLite cannot change a CHECK, so
-- orders is rebuilt, and with it order_items and order_item_addons, which point at it:
-- D1 always enforces foreign keys, so a parent with referencing rows cannot be dropped.
-- The copies point at each other's __new_ names, so dropping the old tables (children
-- first) breaks no reference; renaming the copies then rewrites those references to the
-- final names. Data is copied unchanged; existing orders were all decided by staff
-- (auto_confirmed = 0). The generated PRAGMA foreign_keys lines are left out (D1 ignores
-- them).
CREATE TABLE `branch_settings` (
	`branch_id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`order_confirmation` text NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by_user_id` text NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`branch_id`,`tenant_id`) REFERENCES `branches`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "branch_settings_order_confirmation_check" CHECK("order_confirmation" IN ('staff', 'auto')),
	CONSTRAINT "branch_settings_updated_check" CHECK("updated_at" >= 0)
);
--> statement-breakpoint
CREATE TABLE `__new_orders` (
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
	`auto_confirmed` integer DEFAULT false NOT NULL,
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
        AND "auto_confirmed" IN (0, 1)
        AND ("decided_by_user_id" IS NOT NULL)
          = ("decided_at" IS NOT NULL AND "auto_confirmed" = 0)
        AND ("auto_confirmed" = 0
          OR ("status" NOT IN ('placed', 'rejected') AND "decided_at" = "placed_at"))
        AND ("status" = 'rejected') = ("reject_reason" IS NOT NULL)),
	CONSTRAINT "orders_text_check" CHECK(("note" IS NULL OR length("note") BETWEEN 1 AND 200)
        AND ("reject_reason" IS NULL
          OR length("reject_reason") BETWEEN 1 AND 200)),
	CONSTRAINT "orders_version_check" CHECK("version" >= 1)
);
--> statement-breakpoint
INSERT INTO `__new_orders`("id", "tenant_id", "branch_id", "table_id", "dining_session_id", "guest_session_id", "number", "status", "guest_number", "guest_name", "note", "subtotal_minor", "tax_minor", "total_minor", "tax_inclusive", "placed_at", "decided_at", "decided_by_user_id", "auto_confirmed", "reject_reason", "version") SELECT "id", "tenant_id", "branch_id", "table_id", "dining_session_id", "guest_session_id", "number", "status", "guest_number", "guest_name", "note", "subtotal_minor", "tax_minor", "total_minor", "tax_inclusive", "placed_at", "decided_at", "decided_by_user_id", 0, "reject_reason", "version" FROM `orders`;
--> statement-breakpoint
-- Target of the copied lines' composite key until the final index is made below.
CREATE UNIQUE INDEX `__tmp_orders_id_tenant` ON `__new_orders` (`id`,`tenant_id`);
--> statement-breakpoint
CREATE TABLE `__new_order_items` (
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
	FOREIGN KEY (`order_id`,`tenant_id`) REFERENCES `__new_orders`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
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
INSERT INTO `__new_order_items`("id", "tenant_id", "order_id", "line_number", "menu_item_id", "variant_id", "item_name", "variant_name", "food_type", "quantity", "unit_price_minor", "tax_rate_bps", "subtotal_minor", "tax_minor", "total_minor", "note") SELECT "id", "tenant_id", "order_id", "line_number", "menu_item_id", "variant_id", "item_name", "variant_name", "food_type", "quantity", "unit_price_minor", "tax_rate_bps", "subtotal_minor", "tax_minor", "total_minor", "note" FROM `order_items`;
--> statement-breakpoint
CREATE UNIQUE INDEX `__tmp_order_items_id_tenant` ON `__new_order_items` (`id`,`tenant_id`);
--> statement-breakpoint
CREATE TABLE `__new_order_item_addons` (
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
	FOREIGN KEY (`order_item_id`,`tenant_id`) REFERENCES `__new_order_items`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`option_id`,`tenant_id`) REFERENCES `addon_options`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "order_item_addons_food_type_check" CHECK("food_type" IN ('veg', 'non_veg', 'egg')),
	CONSTRAINT "order_item_addons_check" CHECK("price_minor" >= 0 AND "sort_order" >= 0
        AND length("group_name") >= 1 AND length("option_name") >= 1)
);
--> statement-breakpoint
INSERT INTO `__new_order_item_addons`("id", "tenant_id", "order_item_id", "option_id", "group_name", "option_name", "price_minor", "food_type", "sort_order") SELECT "id", "tenant_id", "order_item_id", "option_id", "group_name", "option_name", "price_minor", "food_type", "sort_order" FROM `order_item_addons`;
--> statement-breakpoint
-- The old tables: children first, so no row ever points at a dropped table.
DROP TABLE `order_item_addons`;
--> statement-breakpoint
DROP TABLE `order_items`;
--> statement-breakpoint
DROP TABLE `orders`;
--> statement-breakpoint
-- Renaming rewrites the copies' foreign keys from the __new_ names to the final names.
ALTER TABLE `__new_orders` RENAME TO `orders`;
--> statement-breakpoint
ALTER TABLE `__new_order_items` RENAME TO `order_items`;
--> statement-breakpoint
ALTER TABLE `__new_order_item_addons` RENAME TO `order_item_addons`;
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
CREATE UNIQUE INDEX `order_items_line_unique` ON `order_items` (`order_id`,`line_number`);
--> statement-breakpoint
CREATE UNIQUE INDEX `order_items_id_tenant_unique` ON `order_items` (`id`,`tenant_id`);
--> statement-breakpoint
CREATE INDEX `order_items_item_idx` ON `order_items` (`tenant_id`,`menu_item_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `order_item_addons_option_unique` ON `order_item_addons` (`order_item_id`,`option_id`);
--> statement-breakpoint
DROP INDEX `__tmp_orders_id_tenant`;
--> statement-breakpoint
DROP INDEX `__tmp_order_items_id_tenant`;
