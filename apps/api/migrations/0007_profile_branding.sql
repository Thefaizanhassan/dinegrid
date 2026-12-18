CREATE TABLE `media_assets` (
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
	CONSTRAINT "media_assets_purpose_check" CHECK("purpose" IN ('logo', 'banner')),
	CONSTRAINT "media_assets_content_type_check" CHECK("content_type" IN ('image/png', 'image/jpeg', 'image/webp')),
	CONSTRAINT "media_assets_key_check" CHECK("r2_key" = 'tenants/' || "tenant_id" || '/branding/' || "id" || '.' ||
        CASE "content_type" WHEN 'image/png' THEN 'png' WHEN 'image/jpeg' THEN 'jpg' ELSE 'webp' END),
	CONSTRAINT "media_assets_size_check" CHECK("byte_size" BETWEEN 1 AND 10485760 AND "width" BETWEEN 1 AND 10000 AND "height" BETWEEN 1 AND 10000),
	CONSTRAINT "media_assets_sha256_check" CHECK(length("sha256") = 64 AND "sha256" NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "media_assets_deleted_check" CHECK(("deleted_at" IS NULL AND "purged_at" IS NULL)
        OR ("deleted_at" >= "created_at" AND ("purged_at" IS NULL OR "purged_at" >= "deleted_at")))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `media_assets_r2_key_unique` ON `media_assets` (`r2_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `media_assets_id_tenant_unique` ON `media_assets` (`id`,`tenant_id`);--> statement-breakpoint
CREATE INDEX `media_assets_tenant_idx` ON `media_assets` (`tenant_id`,`deleted_at`);--> statement-breakpoint
CREATE TABLE `tenant_profiles` (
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
	FOREIGN KEY (`logo_media_id`,`tenant_id`) REFERENCES `media_assets`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`banner_media_id`,`tenant_id`) REFERENCES `media_assets`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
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
);
