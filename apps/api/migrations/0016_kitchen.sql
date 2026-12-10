-- Task 3.3: kitchen stations, routing of dishes to stations, and kitchen items.
-- * orders gets a unique index on (id, branch_id, tenant_id): the target of kitchen_items'
--   composite key, so an item's outlet is always its order's outlet.
-- * kitchen_stations, menu_item_stations and kitchen_items are new and start empty. Orders
--   confirmed before this migration have no kitchen items (they are not sent to the kitchen
--   afterwards; D-153).
-- * outbox_events is rebuilt (data kept) because its CHECK lists the event types and a new
--   type, order.kitchen_updated, is added. Nothing references outbox_events, so the plain
--   copy-drop-rename works (the PRAGMA lines are ignored by D1).
CREATE UNIQUE INDEX `orders_id_branch_tenant_unique` ON `orders` (`id`,`branch_id`,`tenant_id`);
--> statement-breakpoint
CREATE TABLE `kitchen_stations` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`name` text NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`status` text NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`branch_id`,`tenant_id`) REFERENCES `branches`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "kitchen_stations_check" CHECK(length(trim("name")) BETWEEN 1 AND 40
        AND "status" IN ('active', 'archived')
        AND ("status" = 'archived') = ("archived_at" IS NOT NULL)
        AND "is_default" IN (0, 1)
        AND NOT ("is_default" = 1 AND "status" = 'archived'))
);
--> statement-breakpoint
CREATE INDEX `kitchen_stations_tenant_branch_idx` ON `kitchen_stations` (`tenant_id`,`branch_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `kitchen_stations_branch_name_unique` ON `kitchen_stations` (`branch_id`,`name`) WHERE "status" = 'active';
--> statement-breakpoint
CREATE UNIQUE INDEX `kitchen_stations_branch_default_unique` ON `kitchen_stations` (`branch_id`) WHERE "is_default" = 1;
--> statement-breakpoint
CREATE UNIQUE INDEX `kitchen_stations_id_branch_tenant_unique` ON `kitchen_stations` (`id`,`branch_id`,`tenant_id`);
--> statement-breakpoint
CREATE TABLE `menu_item_stations` (
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`menu_item_id` text NOT NULL,
	`station_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`menu_item_id`, `branch_id`),
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`menu_item_id`,`tenant_id`) REFERENCES `menu_items`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`station_id`,`branch_id`,`tenant_id`) REFERENCES `kitchen_stations`(`id`,`branch_id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "menu_item_stations_updated_check" CHECK("updated_at" >= 0)
);
--> statement-breakpoint
CREATE INDEX `menu_item_stations_branch_idx` ON `menu_item_stations` (`tenant_id`,`branch_id`);
--> statement-breakpoint
CREATE INDEX `menu_item_stations_station_idx` ON `menu_item_stations` (`station_id`);
--> statement-breakpoint
CREATE TABLE `kitchen_items` (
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
	FOREIGN KEY (`order_item_id`,`tenant_id`) REFERENCES `order_items`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_id`,`branch_id`,`tenant_id`) REFERENCES `orders`(`id`,`branch_id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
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
CREATE INDEX `kitchen_items_branch_status_idx` ON `kitchen_items` (`tenant_id`,`branch_id`,`status`,`queued_at`);
--> statement-breakpoint
CREATE INDEX `kitchen_items_order_idx` ON `kitchen_items` (`tenant_id`,`order_id`);
--> statement-breakpoint
CREATE INDEX `kitchen_items_station_idx` ON `kitchen_items` (`station_id`,`status`);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;
--> statement-breakpoint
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
	CONSTRAINT "outbox_events_check" CHECK("type" IN ('order.placed', 'order.confirmed', 'order.rejected', 'order.kitchen_updated', 'dining.guest_joined', 'dining.guest_left', 'dining.guest_updated', 'dining.closed', 'assignment.changed')
        AND "entity_type" IN ('order', 'dining_session', 'guest_session', 'table')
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
PRAGMA foreign_keys=ON;
--> statement-breakpoint
CREATE INDEX `outbox_events_due_idx` ON `outbox_events` (`next_attempt_at`) WHERE "delivered_at" IS NULL AND "failed_at" IS NULL;
--> statement-breakpoint
CREATE INDEX `outbox_events_created_idx` ON `outbox_events` (`created_at`);
