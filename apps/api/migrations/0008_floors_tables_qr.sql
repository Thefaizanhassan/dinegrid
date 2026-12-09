CREATE TABLE `dining_tables` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`floor_id` text NOT NULL,
	`code` text NOT NULL,
	`seats` integer NOT NULL,
	`sort_order` integer NOT NULL,
	`status` text NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`floor_id`,`branch_id`,`tenant_id`) REFERENCES `floors`(`id`,`branch_id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "dining_tables_code_check" CHECK(length("code") BETWEEN 1 AND 12
        AND "code" NOT GLOB '*[^A-Z0-9-]*'
        AND "code" NOT GLOB '-*'
        AND "code" NOT GLOB '*-'
        AND "code" NOT GLOB '*--*'),
	CONSTRAINT "dining_tables_seats_check" CHECK("seats" BETWEEN 1 AND 50),
	CONSTRAINT "dining_tables_sort_order_check" CHECK("sort_order" BETWEEN 0 AND 10000),
	CONSTRAINT "dining_tables_status_check" CHECK("status" IN ('active', 'archived')),
	CONSTRAINT "dining_tables_archived_check" CHECK(("status" = 'archived') = ("archived_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `dining_tables_branch_code_unique` ON `dining_tables` (`branch_id`,`code`);--> statement-breakpoint
CREATE INDEX `dining_tables_tenant_branch_idx` ON `dining_tables` (`tenant_id`,`branch_id`,`status`);--> statement-breakpoint
CREATE INDEX `dining_tables_floor_idx` ON `dining_tables` (`floor_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `dining_tables_id_branch_tenant_unique` ON `dining_tables` (`id`,`branch_id`,`tenant_id`);--> statement-breakpoint
CREATE TABLE `floors` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`name` text NOT NULL,
	`sort_order` integer NOT NULL,
	`status` text NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`branch_id`,`tenant_id`) REFERENCES `branches`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "floors_name_check" CHECK(length(trim("name")) BETWEEN 1 AND 60),
	CONSTRAINT "floors_sort_order_check" CHECK("sort_order" BETWEEN 0 AND 10000),
	CONSTRAINT "floors_status_check" CHECK("status" IN ('active', 'archived')),
	CONSTRAINT "floors_archived_check" CHECK(("status" = 'archived') = ("archived_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX `floors_tenant_branch_idx` ON `floors` (`tenant_id`,`branch_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `floors_branch_name_unique` ON `floors` (`branch_id`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `floors_id_branch_tenant_unique` ON `floors` (`id`,`branch_id`,`tenant_id`);--> statement-breakpoint
CREATE TABLE `qr_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`table_id` text NOT NULL,
	`token` text NOT NULL,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`table_id`,`branch_id`,`tenant_id`) REFERENCES `dining_tables`(`id`,`branch_id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "qr_codes_token_check" CHECK(length("token") = 32 AND "token" NOT GLOB '*[^A-Za-z0-9_-]*'),
	CONSTRAINT "qr_codes_revoked_check" CHECK("revoked_at" IS NULL OR "revoked_at" >= "created_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `qr_codes_token_unique` ON `qr_codes` (`token`);--> statement-breakpoint
CREATE UNIQUE INDEX `qr_codes_active_table_unique` ON `qr_codes` (`table_id`) WHERE "revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX `qr_codes_tenant_table_idx` ON `qr_codes` (`tenant_id`,`table_id`);