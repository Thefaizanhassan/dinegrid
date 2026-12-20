-- Reviews and feedback after service (D-228): the restaurant's review and social links,
-- shown to guests once the bill is issued when turned on, and one feedback per guest per sitting.
CREATE TABLE `guest_feedback` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`dining_session_id` text NOT NULL,
	`guest_session_id` text NOT NULL,
	`rating` integer,
	`message` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`branch_id`,`tenant_id`) REFERENCES `branches`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`dining_session_id`,`tenant_id`) REFERENCES `dining_sessions`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`guest_session_id`,`tenant_id`) REFERENCES `guest_sessions`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "guest_feedback_check" CHECK(("rating" IS NULL OR "rating" BETWEEN 1 AND 5)
        AND ("message" IS NULL OR length(trim("message")) BETWEEN 1 AND 1000)
        AND ("rating" IS NOT NULL OR "message" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `guest_feedback_guest_unique` ON `guest_feedback` (`guest_session_id`);--> statement-breakpoint
CREATE INDEX `guest_feedback_branch_idx` ON `guest_feedback` (`tenant_id`,`branch_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `review_settings` (
	`tenant_id` text PRIMARY KEY NOT NULL,
	`enabled` integer NOT NULL,
	`google_review_url` text,
	`instagram_url` text,
	`links` text NOT NULL,
	`version` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by_user_id` text NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "review_settings_check" CHECK("enabled" IN (0, 1) AND ("google_review_url" IS NULL OR ("google_review_url" LIKE 'https://%' AND length("google_review_url") <= 300))
        AND ("instagram_url" IS NULL OR ("instagram_url" LIKE 'https://%' AND length("instagram_url") <= 300))
        AND json_valid("links") AND json_type("links") = 'array'
        AND json_array_length("links") <= 5
        AND "version" >= 1)
);
