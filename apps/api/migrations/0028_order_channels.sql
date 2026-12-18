-- D-215: orders from food ordering platforms (Zomato, Swiggy, others).
--
-- orders gets source and fulfilment, the platform's order id and name, how the order reached
-- DineGrid (typed in by staff or sent by an integration), customer contact, the platform's
-- charges, discount and payment status, a staff note, and cancellation; table_id and
-- dining_session_id become nullable (platform orders have no table), and a platform order
-- id is unique per restaurant, platform and name. order_items.menu_item_id/variant_id and
-- order_item_addons.option_id become nullable (a platform dish kept by name until it is
-- matched to the menu), with the platform's own item reference.
--
-- SQLite cannot relax NOT NULL or change a CHECK in place, so orders is rebuilt with every
-- table that points at it or its lines: order_items, order_item_addons, kitchen_items and
-- bill_lines (docs/database.md, "Rebuilding a table that others reference"; first used in
-- 0015). Existing orders keep their data: staff-taken ones get source 'staff', the rest
-- 'dinegrid', all 'dine_in'. The generated PRAGMA foreign_keys lines are left out.
--> statement-breakpoint
CREATE TABLE `__new_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`table_id` text,
	`dining_session_id` text,
	`source` text NOT NULL,
	`fulfilment` text NOT NULL,
	`capture` text,
	`platform_name` text,
	`external_order_id` text,
	`integration_id` text,
	`customer_name` text,
	`customer_phone` text,
	`payment_status` text,
	`payment_method` text,
	`discount_minor` integer DEFAULT 0 NOT NULL,
	`delivery_charge_minor` integer DEFAULT 0 NOT NULL,
	`packaging_charge_minor` integer DEFAULT 0 NOT NULL,
	`staff_note` text,
	`cancelled_at` integer,
	`cancel_reason` text,
	`guest_session_id` text,
	`taken_by_user_id` text,
	`number` integer NOT NULL,
	`status` text NOT NULL,
	`guest_number` integer,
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
	FOREIGN KEY (`taken_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`decided_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`dining_session_id`,`table_id`,`branch_id`,`tenant_id`) REFERENCES `dining_sessions`(`id`,`table_id`,`branch_id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`guest_session_id`,`tenant_id`) REFERENCES `guest_sessions`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "orders_status_check" CHECK("status" IN ('placed', 'confirmed', 'rejected', 'cancelled')),
	CONSTRAINT "orders_number_check" CHECK("number" >= 1 AND ("guest_number" IS NULL OR "guest_number" >= 1)),
	CONSTRAINT "orders_source_values_check" CHECK("source" IN ('dinegrid', 'staff', 'zomato', 'swiggy', 'other')
        AND "fulfilment" IN ('dine_in', 'takeaway', 'delivery')),
	CONSTRAINT "orders_source_check" CHECK(CASE WHEN "source" IN ('zomato', 'swiggy', 'other') THEN
          "table_id" IS NULL AND "dining_session_id" IS NULL
          AND "guest_session_id" IS NULL AND "guest_number" IS NULL
          AND "guest_name" IS NULL
          AND "capture" IS NOT NULL AND "capture" IN ('manual', 'integration')
          AND "platform_name" IS NOT NULL AND "external_order_id" IS NOT NULL
          AND "payment_status" IS NOT NULL
          AND "payment_status" IN ('paid_online', 'cash_on_delivery', 'pay_at_pickup', 'paid_at_pickup', 'unknown')
          AND ("capture" = 'manual') = ("taken_by_user_id" IS NOT NULL)
          AND ("capture" = 'integration') = ("integration_id" IS NOT NULL)
          AND ("taken_by_user_id" IS NULL OR ("status" IN ('confirmed', 'cancelled')
            AND "decided_by_user_id" = "taken_by_user_id"
            AND "decided_at" = "placed_at"))
        ELSE
          "table_id" IS NOT NULL AND "dining_session_id" IS NOT NULL
          AND "fulfilment" = 'dine_in'
          AND "capture" IS NULL AND "platform_name" IS NULL
          AND "external_order_id" IS NULL AND "integration_id" IS NULL
          AND "customer_name" IS NULL AND "customer_phone" IS NULL
          AND "payment_status" IS NULL AND "payment_method" IS NULL
          AND "staff_note" IS NULL
          AND "discount_minor" = 0 AND "delivery_charge_minor" = 0
          AND "packaging_charge_minor" = 0
          AND "status" <> 'cancelled'
          AND ("source" = 'staff') = ("taken_by_user_id" IS NOT NULL)
          AND ("guest_session_id" IS NULL) = ("guest_number" IS NULL)
          AND ("guest_session_id" IS NULL) = ("taken_by_user_id" IS NOT NULL)
          AND ("taken_by_user_id" IS NULL OR ("status" = 'confirmed'
            AND "decided_by_user_id" = "taken_by_user_id"
            AND "decided_at" = "placed_at" AND "guest_name" IS NULL))
        END),
	CONSTRAINT "orders_amounts_check" CHECK("subtotal_minor" >= 0 AND "tax_minor" >= 0
        AND "tax_inclusive" IN (0, 1)
        AND "discount_minor" >= 0 AND "delivery_charge_minor" >= 0
        AND "packaging_charge_minor" >= 0 AND "total_minor" >= 0
        AND "total_minor" = "subtotal_minor"
          + CASE WHEN "tax_inclusive" = 1 THEN 0 ELSE "tax_minor" END
          + "delivery_charge_minor" + "packaging_charge_minor" - "discount_minor"
        AND ("tax_inclusive" = 0 OR "tax_minor" <= "subtotal_minor")),
	CONSTRAINT "orders_decision_check" CHECK(("status" = 'cancelled'
          OR ("status" = 'placed') = ("decided_at" IS NULL))
        AND ("decided_at" IS NULL OR "decided_at" >= "placed_at")
        AND "auto_confirmed" IN (0, 1)
        AND ("decided_by_user_id" IS NOT NULL)
          = ("decided_at" IS NOT NULL AND "auto_confirmed" = 0)
        AND ("auto_confirmed" = 0
          OR ("status" NOT IN ('placed', 'rejected') AND "decided_at" = "placed_at"))
        AND ("status" = 'rejected') = ("reject_reason" IS NOT NULL)
        AND ("status" = 'cancelled') = ("cancelled_at" IS NOT NULL)
        AND ("cancelled_at" IS NULL) = ("cancel_reason" IS NULL)
        AND ("cancelled_at" IS NULL OR "cancelled_at" >= "placed_at")),
	CONSTRAINT "orders_text_check" CHECK(("note" IS NULL OR length("note") BETWEEN 1 AND 200)
        AND ("reject_reason" IS NULL
          OR length("reject_reason") BETWEEN 1 AND 200)
        AND ("cancel_reason" IS NULL
          OR length("cancel_reason") BETWEEN 1 AND 200)
        AND ("platform_name" IS NULL
          OR length("platform_name") BETWEEN 1 AND 40)
        AND ("external_order_id" IS NULL
          OR length("external_order_id") BETWEEN 1 AND 64)
        AND ("customer_name" IS NULL
          OR length("customer_name") BETWEEN 1 AND 80)
        AND ("customer_phone" IS NULL
          OR length("customer_phone") BETWEEN 1 AND 20)
        AND ("payment_method" IS NULL
          OR length("payment_method") BETWEEN 1 AND 40)
        AND ("staff_note" IS NULL
          OR length("staff_note") BETWEEN 1 AND 200)),
	CONSTRAINT "orders_version_check" CHECK("version" >= 1)
);
--> statement-breakpoint
INSERT INTO `__new_orders`("id", "tenant_id", "branch_id", "table_id", "dining_session_id", "source", "fulfilment", "capture", "platform_name", "external_order_id", "integration_id", "customer_name", "customer_phone", "payment_status", "payment_method", "discount_minor", "delivery_charge_minor", "packaging_charge_minor", "staff_note", "cancelled_at", "cancel_reason", "guest_session_id", "taken_by_user_id", "number", "status", "guest_number", "guest_name", "note", "subtotal_minor", "tax_minor", "total_minor", "tax_inclusive", "placed_at", "decided_at", "decided_by_user_id", "auto_confirmed", "reject_reason", "version") SELECT "id", "tenant_id", "branch_id", "table_id", "dining_session_id", CASE WHEN "taken_by_user_id" IS NULL THEN 'dinegrid' ELSE 'staff' END, 'dine_in', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 0, 0, 0, NULL, NULL, NULL, "guest_session_id", "taken_by_user_id", "number", "status", "guest_number", "guest_name", "note", "subtotal_minor", "tax_minor", "total_minor", "tax_inclusive", "placed_at", "decided_at", "decided_by_user_id", "auto_confirmed", "reject_reason", "version" FROM `orders`;
--> statement-breakpoint
-- Targets of the copies' composite keys until the final indexes are made below.
CREATE UNIQUE INDEX `__tmp_orders_id_tenant` ON `__new_orders` (`id`,`tenant_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `__tmp_orders_id_branch_tenant` ON `__new_orders` (`id`,`branch_id`,`tenant_id`);
--> statement-breakpoint
CREATE TABLE `__new_order_items` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`order_id` text NOT NULL,
	`line_number` integer NOT NULL,
	`menu_item_id` text,
	`variant_id` text,
	`platform_item_ref` text,
	`item_name` text NOT NULL,
	`variant_name` text NOT NULL,
	`food_type` text,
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
	CONSTRAINT "order_items_food_type_check" CHECK(("food_type" IS NULL OR "food_type" IN ('veg', 'non_veg', 'egg'))
        AND ("menu_item_id" IS NULL) = ("variant_id" IS NULL)
        AND ("menu_item_id" IS NULL OR "food_type" IS NOT NULL)),
	CONSTRAINT "order_items_amounts_check" CHECK("line_number" >= 1
        AND "quantity" BETWEEN 1 AND 20
        AND "unit_price_minor" >= 0 AND "tax_rate_bps" >= 0 AND "tax_minor" >= 0
        AND "subtotal_minor" = "unit_price_minor" * "quantity"
        AND "total_minor" IN ("subtotal_minor", "subtotal_minor" + "tax_minor")),
	CONSTRAINT "order_items_text_check" CHECK(length("item_name") BETWEEN 1 AND 120
        AND length("variant_name") BETWEEN 1 AND 120
        AND ("platform_item_ref" IS NULL
          OR length("platform_item_ref") BETWEEN 1 AND 64)
        AND ("note" IS NULL OR length("note") BETWEEN 1 AND 100))
);
--> statement-breakpoint
INSERT INTO `__new_order_items`("id", "tenant_id", "order_id", "line_number", "menu_item_id", "variant_id", "platform_item_ref", "item_name", "variant_name", "food_type", "quantity", "unit_price_minor", "tax_rate_bps", "subtotal_minor", "tax_minor", "total_minor", "note") SELECT "id", "tenant_id", "order_id", "line_number", "menu_item_id", "variant_id", NULL, "item_name", "variant_name", "food_type", "quantity", "unit_price_minor", "tax_rate_bps", "subtotal_minor", "tax_minor", "total_minor", "note" FROM `order_items`;
--> statement-breakpoint
CREATE UNIQUE INDEX `__tmp_order_items_id_tenant` ON `__new_order_items` (`id`,`tenant_id`);
--> statement-breakpoint
CREATE TABLE `__new_order_item_addons` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`order_item_id` text NOT NULL,
	`option_id` text,
	`group_name` text NOT NULL,
	`option_name` text NOT NULL,
	`price_minor` integer NOT NULL,
	`food_type` text,
	`sort_order` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_item_id`,`tenant_id`) REFERENCES `__new_order_items`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`option_id`,`tenant_id`) REFERENCES `addon_options`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "order_item_addons_food_type_check" CHECK(("option_id" IS NULL OR "food_type" IS NOT NULL)
        AND ("food_type" IS NULL OR "food_type" IN ('veg', 'non_veg', 'egg'))),
	CONSTRAINT "order_item_addons_check" CHECK("price_minor" >= 0 AND "sort_order" >= 0
        AND length("group_name") >= 1 AND length("option_name") >= 1)
);
--> statement-breakpoint
INSERT INTO `__new_order_item_addons`("id", "tenant_id", "order_item_id", "option_id", "group_name", "option_name", "price_minor", "food_type", "sort_order") SELECT "id", "tenant_id", "order_item_id", "option_id", "group_name", "option_name", "price_minor", "food_type", "sort_order" FROM `order_item_addons`;
--> statement-breakpoint
CREATE TABLE `__new_kitchen_items` (
	`order_item_id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`order_id` text NOT NULL,
	`station_id` text,
	`status` text NOT NULL,
	`queued_at` integer NOT NULL,
	`started_at` integer,
	`ready_at` integer,
	`served_at` integer,
	`updated_at` integer NOT NULL,
	`updated_by_user_id` text,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_item_id`,`tenant_id`) REFERENCES `__new_order_items`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_id`,`branch_id`,`tenant_id`) REFERENCES `__new_orders`(`id`,`branch_id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`station_id`,`branch_id`,`tenant_id`) REFERENCES `kitchen_stations`(`id`,`branch_id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "kitchen_items_status_check" CHECK("status" IN ('queued', 'preparing', 'ready', 'served')),
	CONSTRAINT "kitchen_items_steps_check" CHECK(("started_at" IS NULL) = ("status" = 'queued')
        AND ("ready_at" IS NULL) = ("status" IN ('queued', 'preparing'))
        AND ("served_at" IS NULL) = ("status" <> 'served')
        AND ("started_at" IS NULL OR "started_at" >= "queued_at")
        AND ("ready_at" IS NULL OR "ready_at" >= "started_at")
        AND ("served_at" IS NULL OR "served_at" >= "ready_at")
        AND "updated_at" >= "queued_at"
        AND "version" >= 1)
);
--> statement-breakpoint
INSERT INTO `__new_kitchen_items`("order_item_id", "tenant_id", "branch_id", "order_id", "station_id", "status", "queued_at", "started_at", "ready_at", "served_at", "updated_at", "updated_by_user_id", "version") SELECT "order_item_id", "tenant_id", "branch_id", "order_id", "station_id", "status", "queued_at", "started_at", "ready_at", "served_at", "updated_at", "updated_by_user_id", "version" FROM `kitchen_items`;
--> statement-breakpoint
CREATE TABLE `__new_bill_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`bill_id` text NOT NULL,
	`order_item_id` text NOT NULL,
	`order_number` integer NOT NULL,
	`line_number` integer NOT NULL,
	`description` text NOT NULL,
	`quantity` integer NOT NULL,
	`unit_price_minor` integer NOT NULL,
	`amount_minor` integer NOT NULL,
	`tax_rate_bps` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bill_id`,`tenant_id`) REFERENCES `bills`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_item_id`,`tenant_id`) REFERENCES `__new_order_items`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "bill_lines_check" CHECK("order_number" >= 1 AND "line_number" >= 1 AND "quantity" >= 1
        AND "unit_price_minor" >= 0
        AND "amount_minor" = "unit_price_minor" * "quantity"
        AND "tax_rate_bps" BETWEEN 0 AND 4000
        AND length("description") >= 1)
);
--> statement-breakpoint
INSERT INTO `__new_bill_lines`("id", "tenant_id", "bill_id", "order_item_id", "order_number", "line_number", "description", "quantity", "unit_price_minor", "amount_minor", "tax_rate_bps") SELECT "id", "tenant_id", "bill_id", "order_item_id", "order_number", "line_number", "description", "quantity", "unit_price_minor", "amount_minor", "tax_rate_bps" FROM `bill_lines`;
--> statement-breakpoint
-- The old tables: children first, so no row ever points at a dropped table.
DROP TABLE `bill_lines`;
--> statement-breakpoint
DROP TABLE `kitchen_items`;
--> statement-breakpoint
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
ALTER TABLE `__new_kitchen_items` RENAME TO `kitchen_items`;
--> statement-breakpoint
ALTER TABLE `__new_bill_lines` RENAME TO `bill_lines`;
--> statement-breakpoint
-- The outbox gains the event types order.cancelled and order.updated (nothing points at it).
CREATE TABLE `__new_outbox_events` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`dining_session_id` text,
	`type` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`data` text NOT NULL,
	`created_at` integer NOT NULL,
	`delivered_at` integer,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer NOT NULL,
	`failed_at` integer,
	`last_error` text,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "outbox_events_check" CHECK("type" IN ('order.placed', 'order.confirmed', 'order.rejected', 'order.cancelled', 'order.updated', 'order.kitchen_updated', 'dining.guest_joined', 'dining.guest_left', 'dining.guest_updated', 'dining.closed', 'assignment.changed', 'assistance.requested', 'assistance.updated', 'table.updated')
        AND "entity_type" IN ('order', 'dining_session', 'guest_session', 'table', 'assistance_request')
        AND json_valid("data") AND json_type("data") = 'object'
        AND "attempts" >= 0
        AND ("delivered_at" IS NULL OR "failed_at" IS NULL)
        AND ("last_error" IS NULL OR length("last_error") <= 500))
);
--> statement-breakpoint
INSERT INTO `__new_outbox_events`("id", "tenant_id", "branch_id", "dining_session_id", "type", "entity_type", "entity_id", "data", "created_at", "delivered_at", "attempts", "next_attempt_at", "failed_at", "last_error") SELECT "id", "tenant_id", "branch_id", "dining_session_id", "type", "entity_type", "entity_id", "data", "created_at", "delivered_at", "attempts", "next_attempt_at", "failed_at", "last_error" FROM `outbox_events`;
--> statement-breakpoint
DROP TABLE `outbox_events`;
--> statement-breakpoint
ALTER TABLE `__new_outbox_events` RENAME TO `outbox_events`;
--> statement-breakpoint
CREATE UNIQUE INDEX `order_item_addons_option_unique` ON `order_item_addons` (`order_item_id`,`option_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `order_items_line_unique` ON `order_items` (`order_id`,`line_number`);
--> statement-breakpoint
CREATE UNIQUE INDEX `order_items_id_tenant_unique` ON `order_items` (`id`,`tenant_id`);
--> statement-breakpoint
CREATE INDEX `order_items_item_idx` ON `order_items` (`tenant_id`,`menu_item_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `orders_branch_number_unique` ON `orders` (`branch_id`,`number`);
--> statement-breakpoint
CREATE UNIQUE INDEX `orders_id_tenant_unique` ON `orders` (`id`,`tenant_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `orders_id_branch_tenant_unique` ON `orders` (`id`,`branch_id`,`tenant_id`);
--> statement-breakpoint
CREATE INDEX `orders_branch_status_idx` ON `orders` (`tenant_id`,`branch_id`,`status`,`placed_at`);
--> statement-breakpoint
CREATE INDEX `orders_dining_idx` ON `orders` (`tenant_id`,`dining_session_id`,`placed_at`);
--> statement-breakpoint
CREATE INDEX `orders_tenant_placed_idx` ON `orders` (`tenant_id`,`placed_at`);
--> statement-breakpoint
CREATE INDEX `orders_guest_idx` ON `orders` (`tenant_id`,`guest_session_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `orders_external_unique` ON `orders` (`tenant_id`,`source`,`platform_name`,`external_order_id`) WHERE "external_order_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `outbox_events_due_idx` ON `outbox_events` (`next_attempt_at`) WHERE "delivered_at" IS NULL AND "failed_at" IS NULL;
--> statement-breakpoint
CREATE INDEX `outbox_events_created_idx` ON `outbox_events` (`created_at`);
--> statement-breakpoint
CREATE INDEX `kitchen_items_branch_status_idx` ON `kitchen_items` (`tenant_id`,`branch_id`,`status`,`queued_at`);
--> statement-breakpoint
CREATE INDEX `kitchen_items_order_idx` ON `kitchen_items` (`tenant_id`,`order_id`);
--> statement-breakpoint
CREATE INDEX `kitchen_items_station_idx` ON `kitchen_items` (`station_id`,`status`);
--> statement-breakpoint
CREATE UNIQUE INDEX `bill_lines_order_item_unique` ON `bill_lines` (`order_item_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `bill_lines_line_unique` ON `bill_lines` (`bill_id`,`line_number`);
--> statement-breakpoint
DROP INDEX `__tmp_orders_id_tenant`;
--> statement-breakpoint
DROP INDEX `__tmp_orders_id_branch_tenant`;
--> statement-breakpoint
DROP INDEX `__tmp_order_items_id_tenant`;
