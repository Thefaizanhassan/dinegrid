CREATE TABLE `tenants` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`status` text NOT NULL,
	`currency` text DEFAULT 'INR' NOT NULL,
	`timezone` text DEFAULT 'Asia/Kolkata' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "tenants_status_check" CHECK("status" IN ('pending', 'active', 'suspended', 'closed')),
	CONSTRAINT "tenants_currency_check" CHECK("currency" IN ('INR')),
	CONSTRAINT "tenants_slug_check" CHECK(length("slug") BETWEEN 3 AND 63
        AND "slug" NOT GLOB '*[^a-z0-9-]*'
        AND "slug" NOT GLOB '-*'
        AND "slug" NOT GLOB '*-'
        AND "slug" NOT GLOB '*--*'),
	CONSTRAINT "tenants_name_check" CHECK(length(trim("name")) BETWEEN 1 AND 120),
	CONSTRAINT "tenants_timestamps_check" CHECK("updated_at" >= "created_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tenants_slug_unique` ON `tenants` (`slug`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`phone_e164` text,
	`password_hash` text,
	`display_name` text NOT NULL,
	`platform_role` text,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "users_email_check" CHECK("email" = lower("email") AND length("email") BETWEEN 3 AND 254 AND "email" LIKE '%_@_%'),
	CONSTRAINT "users_phone_check" CHECK("phone_e164" IS NULL OR ("phone_e164" GLOB '+[1-9]*' AND "phone_e164" NOT GLOB '+*[^0-9]*' AND length("phone_e164") BETWEEN 8 AND 16)),
	CONSTRAINT "users_display_name_check" CHECK(length(trim("display_name")) BETWEEN 1 AND 120),
	CONSTRAINT "users_platform_role_check" CHECK("platform_role" IS NULL OR "platform_role" IN ('super_admin')),
	CONSTRAINT "users_status_check" CHECK("status" IN ('active', 'disabled')),
	CONSTRAINT "users_timestamps_check" CHECK("updated_at" >= "created_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);