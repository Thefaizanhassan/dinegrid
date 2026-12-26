-- D-253: a discount per billing period on a plan ('{}' = none, so every price stays as it is).
-- D-254: DineGrid's social media links for the public website's footer.
-- Additive: one new table and one new column with a default.
CREATE TABLE `social_links` (
	`platform` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by_user_id` text,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "social_links_platform_check" CHECK("platform" IN ('instagram', 'facebook', 'linkedin')),
	CONSTRAINT "social_links_url_check" CHECK(length("url") BETWEEN 9 AND 300 AND substr("url", 1, 8) = 'https://')
);
--> statement-breakpoint
ALTER TABLE `subscription_plans` ADD `discounts` text DEFAULT '{}' NOT NULL;