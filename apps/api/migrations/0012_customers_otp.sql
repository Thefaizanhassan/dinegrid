-- Task 2.8: optional phone verification for guests.
--
-- New tables customers (a restaurant's verified phone numbers) and otp_challenges (codes
-- sent, stored as hashes). guest_sessions gets customer_id with a composite foreign key to
-- customers, and a unique (id, tenant_id) index as the target of otp_challenges' key.
-- SQLite cannot add a composite foreign key to an existing table, so guest_sessions is
-- rebuilt: copy, drop, rename. Nothing references guest_sessions yet, and otp_challenges is
-- created only after the rebuild, so no foreign key is ever broken (D1 always enforces
-- them; the generated PRAGMA foreign_keys lines are left out because D1 ignores them).
-- Existing guests are copied unchanged, with no customer.
CREATE TABLE `customers` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`phone` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_verified_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "customers_phone_check" CHECK(length("phone") = 13 AND "phone" GLOB '+91[6-9]*' AND substr("phone", 5) NOT GLOB '*[^0-9]*'),
	CONSTRAINT "customers_time_check" CHECK("last_verified_at" >= "created_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customers_tenant_phone_unique` ON `customers` (`tenant_id`,`phone`);--> statement-breakpoint
CREATE UNIQUE INDEX `customers_id_tenant_unique` ON `customers` (`id`,`tenant_id`);--> statement-breakpoint
CREATE TABLE `__new_guest_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`dining_session_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`guest_number` integer NOT NULL,
	`display_name` text,
	`created_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`ended_at` integer,
	`end_reason` text,
	`customer_id` text,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`customer_id`,`tenant_id`) REFERENCES `customers`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`dining_session_id`,`tenant_id`) REFERENCES `dining_sessions`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "guest_sessions_hash_check" CHECK(length("token_hash") = 64),
	CONSTRAINT "guest_sessions_number_check" CHECK("guest_number" >= 1),
	CONSTRAINT "guest_sessions_name_check" CHECK("display_name" IS NULL OR length(trim("display_name")) BETWEEN 1 AND 30),
	CONSTRAINT "guest_sessions_end_check" CHECK(("ended_at" IS NULL) = ("end_reason" IS NULL)
        AND ("ended_at" IS NULL OR "ended_at" >= "created_at")
        AND "last_seen_at" >= "created_at"
        AND "expires_at" > "created_at"),
	CONSTRAINT "guest_sessions_reason_check" CHECK("end_reason" IS NULL OR "end_reason" IN ('left', 'session_closed', 'moved'))
);
--> statement-breakpoint
INSERT INTO `__new_guest_sessions`("id", "tenant_id", "dining_session_id", "token_hash", "guest_number", "display_name", "created_at", "last_seen_at", "expires_at", "ended_at", "end_reason", "customer_id") SELECT "id", "tenant_id", "dining_session_id", "token_hash", "guest_number", "display_name", "created_at", "last_seen_at", "expires_at", "ended_at", "end_reason", NULL FROM `guest_sessions`;--> statement-breakpoint
DROP TABLE `guest_sessions`;--> statement-breakpoint
ALTER TABLE `__new_guest_sessions` RENAME TO `guest_sessions`;--> statement-breakpoint
CREATE UNIQUE INDEX `guest_sessions_token_hash_unique` ON `guest_sessions` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `guest_sessions_number_unique` ON `guest_sessions` (`dining_session_id`,`guest_number`);--> statement-breakpoint
CREATE INDEX `guest_sessions_dining_idx` ON `guest_sessions` (`tenant_id`,`dining_session_id`,`ended_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `guest_sessions_id_tenant_unique` ON `guest_sessions` (`id`,`tenant_id`);--> statement-breakpoint
CREATE TABLE `otp_challenges` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`purpose` text NOT NULL,
	`guest_session_id` text NOT NULL,
	`phone` text NOT NULL,
	`code_hash` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`provider` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`guest_session_id`,`tenant_id`) REFERENCES `guest_sessions`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "otp_challenges_purpose_check" CHECK("purpose" IN ('guest_phone')),
	CONSTRAINT "otp_challenges_phone_check" CHECK(length("phone") = 13 AND "phone" GLOB '+91[6-9]*' AND substr("phone", 5) NOT GLOB '*[^0-9]*'),
	CONSTRAINT "otp_challenges_hash_check" CHECK(length("code_hash") = 64),
	CONSTRAINT "otp_challenges_attempts_check" CHECK("attempts" BETWEEN 0 AND 5),
	CONSTRAINT "otp_challenges_time_check" CHECK("expires_at" >= "created_at"
        AND ("consumed_at" IS NULL OR "consumed_at" >= "created_at")),
	CONSTRAINT "otp_challenges_provider_check" CHECK(length("provider") BETWEEN 1 AND 32)
);
--> statement-breakpoint
CREATE INDEX `otp_challenges_guest_idx` ON `otp_challenges` (`tenant_id`,`guest_session_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `otp_challenges_phone_idx` ON `otp_challenges` (`phone`,`created_at`);