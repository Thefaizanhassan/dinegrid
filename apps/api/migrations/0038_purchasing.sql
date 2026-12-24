-- Phase 5.5 (D-234): suppliers, purchase orders with their lines, and deliveries against them.
-- New tables only.
CREATE TABLE `purchase_order_lines` (
	`tenant_id` text NOT NULL,
	`purchase_order_id` text NOT NULL,
	`ingredient_id` text NOT NULL,
	`quantity` integer NOT NULL,
	`cost_per_1000_minor` integer NOT NULL,
	`received_quantity` integer DEFAULT 0 NOT NULL,
	`sort_order` integer NOT NULL,
	PRIMARY KEY(`purchase_order_id`, `ingredient_id`),
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`purchase_order_id`,`tenant_id`) REFERENCES `purchase_orders`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`ingredient_id`,`tenant_id`) REFERENCES `ingredients`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "purchase_order_lines_check" CHECK("quantity" BETWEEN 1 AND 1000000000
        AND "received_quantity" BETWEEN 0 AND "quantity"
        AND "cost_per_1000_minor" BETWEEN 0 AND 100000000)
);
--> statement-breakpoint
CREATE INDEX `purchase_order_lines_tenant_idx` ON `purchase_order_lines` (`tenant_id`);--> statement-breakpoint
CREATE TABLE `purchase_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`supplier_id` text NOT NULL,
	`number` integer NOT NULL,
	`status` text NOT NULL,
	`note` text,
	`created_by_user_id` text,
	`sent_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`branch_id`,`tenant_id`) REFERENCES `branches`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supplier_id`,`tenant_id`) REFERENCES `suppliers`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "purchase_orders_check" CHECK("status" IN ('draft', 'sent', 'part_received', 'received', 'closed', 'cancelled')
        AND "number" >= 1
        AND ("note" IS NULL OR length("note") BETWEEN 1 AND 300)
        AND ("sent_at" IS NOT NULL OR "status" IN ('draft', 'cancelled')))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `purchase_orders_number_unique` ON `purchase_orders` (`tenant_id`,`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `purchase_orders_id_tenant_unique` ON `purchase_orders` (`id`,`tenant_id`);--> statement-breakpoint
CREATE INDEX `purchase_orders_branch_idx` ON `purchase_orders` (`tenant_id`,`branch_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `purchase_receipts` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`purchase_order_id` text NOT NULL,
	`request_id` text NOT NULL,
	`note` text,
	`received_by_user_id` text,
	`received_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`received_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`purchase_order_id`,`tenant_id`) REFERENCES `purchase_orders`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "purchase_receipts_check" CHECK("note" IS NULL OR length("note") BETWEEN 1 AND 300)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `purchase_receipts_request_unique` ON `purchase_receipts` (`tenant_id`,`request_id`);--> statement-breakpoint
CREATE INDEX `purchase_receipts_order_idx` ON `purchase_receipts` (`purchase_order_id`);--> statement-breakpoint
CREATE TABLE `suppliers` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`name` text NOT NULL,
	`phone_e164` text,
	`note` text,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "suppliers_check" CHECK(length(trim("name")) BETWEEN 1 AND 100
        AND ("note" IS NULL OR length("note") BETWEEN 1 AND 300)
        AND "status" IN ('active', 'archived'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `suppliers_tenant_name_unique` ON `suppliers` (`tenant_id`,lower("name")) WHERE "status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX `suppliers_id_tenant_unique` ON `suppliers` (`id`,`tenant_id`);--> statement-breakpoint
CREATE INDEX `suppliers_tenant_idx` ON `suppliers` (`tenant_id`,`status`);