-- Task 2.4: menu catalogue, and menu item photos in media_assets.
--
-- media_assets gets a wider CHECK (purpose 'menu_item', stored under tenants/<id>/menu/).
-- SQLite cannot change a CHECK, so the table is rebuilt. D1 always enforces foreign keys,
-- and tenant_profiles points at media_assets, so both are rebuilt together: new copies
-- first, then the old child and parent are dropped (child first, so no reference ever
-- breaks), then the copies are renamed. Renaming also rewrites tenant_profiles' foreign
-- keys to the final name. Data is copied unchanged.
CREATE TABLE `__new_media_assets` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`purpose` text NOT NULL,
	`r2_key` text NOT NULL,
	`content_type` text NOT NULL,
	`byte_size` integer NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`sha256` text NOT NULL,
	`created_by_user_id` text,
	`created_at` integer NOT NULL,
	`deleted_at` integer,
	`purged_at` integer,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "media_assets_purpose_check" CHECK("purpose" IN ('logo', 'banner', 'menu_item')),
	CONSTRAINT "media_assets_content_type_check" CHECK("content_type" IN ('image/png', 'image/jpeg', 'image/webp')),
	CONSTRAINT "media_assets_key_check" CHECK("r2_key" = 'tenants/' || "tenant_id" || '/' ||
        CASE "purpose" WHEN 'menu_item' THEN 'menu' ELSE 'branding' END || '/' || "id" || '.' ||
        CASE "content_type" WHEN 'image/png' THEN 'png' WHEN 'image/jpeg' THEN 'jpg' ELSE 'webp' END),
	CONSTRAINT "media_assets_size_check" CHECK("byte_size" BETWEEN 1 AND 10485760 AND "width" BETWEEN 1 AND 10000 AND "height" BETWEEN 1 AND 10000),
	CONSTRAINT "media_assets_sha256_check" CHECK(length("sha256") = 64 AND "sha256" NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "media_assets_deleted_check" CHECK(("deleted_at" IS NULL AND "purged_at" IS NULL)
        OR ("deleted_at" >= "created_at" AND ("purged_at" IS NULL OR "purged_at" >= "deleted_at")))
);
--> statement-breakpoint
INSERT INTO `__new_media_assets`("id", "tenant_id", "purpose", "r2_key", "content_type", "byte_size", "width", "height", "sha256", "created_by_user_id", "created_at", "deleted_at", "purged_at") SELECT "id", "tenant_id", "purpose", "r2_key", "content_type", "byte_size", "width", "height", "sha256", "created_by_user_id", "created_at", "deleted_at", "purged_at" FROM `media_assets`;--> statement-breakpoint
-- The copied profiles' composite keys need a unique index on the new table right away;
-- it is replaced by the final index below.
CREATE UNIQUE INDEX `__tmp_media_assets_id_tenant` ON `__new_media_assets` (`id`,`tenant_id`);--> statement-breakpoint
CREATE TABLE `__new_tenant_profiles` (
	`tenant_id` text PRIMARY KEY NOT NULL,
	`legal_name` text,
	`contact_email` text,
	`contact_phone_e164` text,
	`description` text,
	`website_url` text,
	`primary_color` text NOT NULL,
	`accent_color` text NOT NULL,
	`font_family` text NOT NULL,
	`theme_mode` text NOT NULL,
	`promo_message` text,
	`logo_media_id` text,
	`banner_media_id` text,
	`version` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`logo_media_id`,`tenant_id`) REFERENCES `__new_media_assets`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`banner_media_id`,`tenant_id`) REFERENCES `__new_media_assets`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "tenant_profiles_colors_check" CHECK("primary_color" GLOB '#[0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F]'
        AND "accent_color" GLOB '#[0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F]'),
	CONSTRAINT "tenant_profiles_font_check" CHECK("font_family" IN ('system', 'serif', 'rounded', 'mono')),
	CONSTRAINT "tenant_profiles_theme_check" CHECK("theme_mode" IN ('light', 'dark', 'system')),
	CONSTRAINT "tenant_profiles_text_check" CHECK(("legal_name" IS NULL OR length("legal_name") <= 200)
        AND ("description" IS NULL OR length("description") <= 500)
        AND ("promo_message" IS NULL OR length("promo_message") <= 140)
        AND ("website_url" IS NULL OR (length("website_url") <= 200
          AND ("website_url" LIKE 'https://%' OR "website_url" LIKE 'http://%')))),
	CONSTRAINT "tenant_profiles_contact_check" CHECK(("contact_email" IS NULL OR ("contact_email" = lower("contact_email") AND "contact_email" LIKE '%_@_%'))
        AND ("contact_phone_e164" IS NULL OR ("contact_phone_e164" GLOB '+[1-9]*' AND "contact_phone_e164" NOT GLOB '+*[^0-9]*'))),
	CONSTRAINT "tenant_profiles_version_check" CHECK("version" >= 1),
	CONSTRAINT "tenant_profiles_timestamps_check" CHECK("updated_at" >= "created_at")
);--> statement-breakpoint
INSERT INTO `__new_tenant_profiles`("tenant_id", "legal_name", "contact_email", "contact_phone_e164", "description", "website_url", "primary_color", "accent_color", "font_family", "theme_mode", "promo_message", "logo_media_id", "banner_media_id", "version", "created_at", "updated_at") SELECT "tenant_id", "legal_name", "contact_email", "contact_phone_e164", "description", "website_url", "primary_color", "accent_color", "font_family", "theme_mode", "promo_message", "logo_media_id", "banner_media_id", "version", "created_at", "updated_at" FROM `tenant_profiles`;--> statement-breakpoint
DROP TABLE `tenant_profiles`;--> statement-breakpoint
DROP TABLE `media_assets`;--> statement-breakpoint
ALTER TABLE `__new_media_assets` RENAME TO `media_assets`;--> statement-breakpoint
ALTER TABLE `__new_tenant_profiles` RENAME TO `tenant_profiles`;--> statement-breakpoint
CREATE UNIQUE INDEX `media_assets_r2_key_unique` ON `media_assets` (`r2_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `media_assets_id_tenant_unique` ON `media_assets` (`id`,`tenant_id`);--> statement-breakpoint
CREATE INDEX `media_assets_tenant_idx` ON `media_assets` (`tenant_id`,`deleted_at`);--> statement-breakpoint
DROP INDEX `__tmp_media_assets_id_tenant`;--> statement-breakpoint
CREATE TABLE `addon_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`name` text NOT NULL,
	`min_select` integer NOT NULL,
	`max_select` integer NOT NULL,
	`status` text NOT NULL,
	`version` integer NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "addon_groups_name_check" CHECK(length("name") BETWEEN 1 AND 60 AND "name" = trim("name")),
	CONSTRAINT "addon_groups_select_check" CHECK("min_select" BETWEEN 0 AND "max_select" AND "max_select" BETWEEN 1 AND 20),
	CONSTRAINT "addon_groups_status_check" CHECK("status" IN ('active', 'archived')),
	CONSTRAINT "addon_groups_archived_check" CHECK(("status" = 'archived') = ("archived_at" IS NOT NULL)),
	CONSTRAINT "addon_groups_version_check" CHECK("version" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `addon_groups_tenant_name_unique` ON `addon_groups` (`tenant_id`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `addon_groups_id_tenant_unique` ON `addon_groups` (`id`,`tenant_id`);--> statement-breakpoint
CREATE TABLE `addon_options` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`group_id` text NOT NULL,
	`name` text NOT NULL,
	`price_minor` integer NOT NULL,
	`food_type` text NOT NULL,
	`sort_order` integer NOT NULL,
	`status` text NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`group_id`,`tenant_id`) REFERENCES `addon_groups`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "addon_options_name_check" CHECK(length("name") BETWEEN 1 AND 60 AND "name" = trim("name")),
	CONSTRAINT "addon_options_price_check" CHECK("price_minor" BETWEEN 0 AND 10000000),
	CONSTRAINT "addon_options_food_type_check" CHECK("food_type" IN ('veg', 'non_veg', 'egg')),
	CONSTRAINT "addon_options_sort_order_check" CHECK("sort_order" BETWEEN 0 AND 10000),
	CONSTRAINT "addon_options_status_check" CHECK("status" IN ('active', 'archived')),
	CONSTRAINT "addon_options_archived_check" CHECK(("status" = 'archived') = ("archived_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX `addon_options_group_idx` ON `addon_options` (`tenant_id`,`group_id`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `addon_options_id_tenant_unique` ON `addon_options` (`id`,`tenant_id`);--> statement-breakpoint
CREATE TABLE `menu_categories` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`sort_order` integer NOT NULL,
	`status` text NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "menu_categories_name_check" CHECK(length("name") BETWEEN 1 AND 60 AND "name" = trim("name")),
	CONSTRAINT "menu_categories_description_check" CHECK("description" IS NULL OR (length("description") BETWEEN 1 AND 200 AND "description" = trim("description"))),
	CONSTRAINT "menu_categories_sort_order_check" CHECK("sort_order" BETWEEN 0 AND 10000),
	CONSTRAINT "menu_categories_status_check" CHECK("status" IN ('active', 'archived')),
	CONSTRAINT "menu_categories_archived_check" CHECK(("status" = 'archived') = ("archived_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `menu_categories_tenant_name_unique` ON `menu_categories` (`tenant_id`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `menu_categories_id_tenant_unique` ON `menu_categories` (`id`,`tenant_id`);--> statement-breakpoint
CREATE TABLE `menu_item_addon_groups` (
	`tenant_id` text NOT NULL,
	`item_id` text NOT NULL,
	`group_id` text NOT NULL,
	`sort_order` integer NOT NULL,
	PRIMARY KEY(`item_id`, `group_id`),
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`,`tenant_id`) REFERENCES `menu_items`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`group_id`,`tenant_id`) REFERENCES `addon_groups`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "menu_item_addon_groups_sort_order_check" CHECK("sort_order" BETWEEN 0 AND 10000)
);
--> statement-breakpoint
CREATE INDEX `menu_item_addon_groups_tenant_idx` ON `menu_item_addon_groups` (`tenant_id`,`item_id`);--> statement-breakpoint
CREATE TABLE `menu_item_outlets` (
	`tenant_id` text NOT NULL,
	`item_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`availability` text NOT NULL,
	`updated_by_user_id` text,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`item_id`, `branch_id`),
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`,`tenant_id`) REFERENCES `menu_items`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`branch_id`,`tenant_id`) REFERENCES `branches`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "menu_item_outlets_availability_check" CHECK("availability" IN ('sold_out', 'hidden'))
);
--> statement-breakpoint
CREATE INDEX `menu_item_outlets_branch_idx` ON `menu_item_outlets` (`tenant_id`,`branch_id`);--> statement-breakpoint
CREATE TABLE `menu_item_variants` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`item_id` text NOT NULL,
	`name` text NOT NULL,
	`price_minor` integer NOT NULL,
	`sort_order` integer NOT NULL,
	`status` text NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`,`tenant_id`) REFERENCES `menu_items`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "menu_item_variants_name_check" CHECK(length("name") BETWEEN 1 AND 40 AND "name" = trim("name")),
	CONSTRAINT "menu_item_variants_price_check" CHECK("price_minor" BETWEEN 0 AND 10000000),
	CONSTRAINT "menu_item_variants_sort_order_check" CHECK("sort_order" BETWEEN 0 AND 10000),
	CONSTRAINT "menu_item_variants_status_check" CHECK("status" IN ('active', 'archived')),
	CONSTRAINT "menu_item_variants_archived_check" CHECK(("status" = 'archived') = ("archived_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX `menu_item_variants_item_idx` ON `menu_item_variants` (`tenant_id`,`item_id`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `menu_item_variants_id_tenant_unique` ON `menu_item_variants` (`id`,`tenant_id`);--> statement-breakpoint
CREATE TABLE `menu_items` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`category_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`food_type` text NOT NULL,
	`tax_rate_bps` integer NOT NULL,
	`image_media_id` text,
	`sort_order` integer NOT NULL,
	`status` text NOT NULL,
	`version` integer NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`category_id`,`tenant_id`) REFERENCES `menu_categories`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`image_media_id`,`tenant_id`) REFERENCES `media_assets`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "menu_items_name_check" CHECK(length("name") BETWEEN 1 AND 80 AND "name" = trim("name")),
	CONSTRAINT "menu_items_description_check" CHECK("description" IS NULL OR (length("description") BETWEEN 1 AND 500 AND "description" = trim("description"))),
	CONSTRAINT "menu_items_food_type_check" CHECK("food_type" IN ('veg', 'non_veg', 'egg')),
	CONSTRAINT "menu_items_tax_rate_check" CHECK("tax_rate_bps" BETWEEN 0 AND 4000 AND "tax_rate_bps" % 25 = 0),
	CONSTRAINT "menu_items_sort_order_check" CHECK("sort_order" BETWEEN 0 AND 10000),
	CONSTRAINT "menu_items_status_check" CHECK("status" IN ('active', 'archived')),
	CONSTRAINT "menu_items_archived_check" CHECK(("status" = 'archived') = ("archived_at" IS NOT NULL)),
	CONSTRAINT "menu_items_version_check" CHECK("version" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `menu_items_category_name_unique` ON `menu_items` (`category_id`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `menu_items_id_tenant_unique` ON `menu_items` (`id`,`tenant_id`);--> statement-breakpoint
CREATE INDEX `menu_items_tenant_idx` ON `menu_items` (`tenant_id`,`status`);
