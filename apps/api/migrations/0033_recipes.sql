-- Phase 5.2 (D-223): recipes — what one portion of a dish's price option or of an add-on
-- option uses of each ingredient. New table only.
CREATE TABLE `recipe_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`variant_id` text,
	`addon_option_id` text,
	`ingredient_id` text NOT NULL,
	`quantity` integer NOT NULL,
	`sort_order` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`variant_id`,`tenant_id`) REFERENCES `menu_item_variants`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`addon_option_id`,`tenant_id`) REFERENCES `addon_options`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`ingredient_id`,`tenant_id`) REFERENCES `ingredients`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "recipe_lines_check" CHECK(("variant_id" IS NULL) <> ("addon_option_id" IS NULL)
        AND "quantity" BETWEEN 1 AND 100000
        AND "sort_order" BETWEEN 0 AND 1000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recipe_lines_variant_unique` ON `recipe_lines` (`variant_id`,`ingredient_id`) WHERE "variant_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `recipe_lines_option_unique` ON `recipe_lines` (`addon_option_id`,`ingredient_id`) WHERE "addon_option_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `recipe_lines_tenant_idx` ON `recipe_lines` (`tenant_id`);--> statement-breakpoint
CREATE INDEX `recipe_lines_ingredient_idx` ON `recipe_lines` (`tenant_id`,`ingredient_id`);