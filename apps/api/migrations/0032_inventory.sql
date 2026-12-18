-- Phase 5.1 (D-222): ingredients shared by the restaurant, stock per outlet, and the
-- stock movement ledger. New tables only.
CREATE TABLE `ingredients` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`name` text NOT NULL,
	`unit` text NOT NULL,
	`category` text,
	`cost_per_1000_minor` integer DEFAULT 0 NOT NULL,
	`status` text NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ingredients_check" CHECK(length(trim("name")) BETWEEN 1 AND 80
        AND "unit" IN ('g', 'ml', 'pc')
        AND ("category" IS NULL
          OR length(trim("category")) BETWEEN 1 AND 40)
        AND "cost_per_1000_minor" BETWEEN 0 AND 100000000
        AND "status" IN ('active', 'archived')
        AND ("status" = 'archived') = ("archived_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX `ingredients_tenant_idx` ON `ingredients` (`tenant_id`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `ingredients_tenant_name_unique` ON `ingredients` (`tenant_id`,lower("name")) WHERE "status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX `ingredients_id_tenant_unique` ON `ingredients` (`id`,`tenant_id`);--> statement-breakpoint
CREATE TABLE `stock_levels` (
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`ingredient_id` text NOT NULL,
	`quantity` integer DEFAULT 0 NOT NULL,
	`reorder_level` integer,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`branch_id`, `ingredient_id`),
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`branch_id`,`tenant_id`) REFERENCES `branches`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`ingredient_id`,`tenant_id`) REFERENCES `ingredients`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "stock_levels_check" CHECK("quantity" BETWEEN -1000000000 AND 1000000000
        AND ("reorder_level" IS NULL
          OR "reorder_level" BETWEEN 0 AND 1000000000))
);
--> statement-breakpoint
CREATE INDEX `stock_levels_tenant_branch_idx` ON `stock_levels` (`tenant_id`,`branch_id`);--> statement-breakpoint
CREATE TABLE `stock_movements` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`ingredient_id` text NOT NULL,
	`kind` text NOT NULL,
	`quantity` integer NOT NULL,
	`balance_after` integer NOT NULL,
	`cost_per_1000_minor` integer NOT NULL,
	`reason` text,
	`source_id` text,
	`created_by_user_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`branch_id`,`ingredient_id`) REFERENCES `stock_levels`(`branch_id`,`ingredient_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`ingredient_id`,`tenant_id`) REFERENCES `ingredients`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "stock_movements_check" CHECK("kind" IN ('opening', 'receipt', 'sale', 'sale_reversal', 'count', 'wastage', 'adjustment')
        AND "quantity" BETWEEN -1000000000 AND 1000000000
        AND ("quantity" <> 0 OR "kind" IN ('opening', 'count'))
        AND "balance_after" BETWEEN -1000000000 AND 1000000000
        AND "cost_per_1000_minor" BETWEEN 0 AND 100000000
        AND ("reason" IS NULL
          OR length(trim("reason")) BETWEEN 1 AND 200))
);
--> statement-breakpoint
CREATE INDEX `stock_movements_ledger_idx` ON `stock_movements` (`tenant_id`,`branch_id`,`ingredient_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `stock_movements_branch_time_idx` ON `stock_movements` (`tenant_id`,`branch_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `stock_movements_source_unique` ON `stock_movements` (`kind`,`source_id`,`ingredient_id`) WHERE "source_id" IS NOT NULL;