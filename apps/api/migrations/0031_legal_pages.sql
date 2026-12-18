-- D-219: legal and information pages edited by the Super Admin (a row overrides the
-- starting text shipped with the code) and the operator details that fill them. New tables only.
CREATE TABLE `legal_details` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by_user_id` text,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "legal_details_key_check" CHECK("key" IN ('company_name', 'company_id', 'registered_address', 'support_email', 'support_phone', 'support_hours', 'grievance_officer', 'grievance_email', 'privacy_email', 'security_email', 'governing_city', 'effective_date', 'data_retention', 'refund_days', 'hosting_regions')),
	CONSTRAINT "legal_details_value_check" CHECK(length("value") BETWEEN 1 AND 300)
);
--> statement-breakpoint
CREATE TABLE `legal_pages` (
	`slug` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by_user_id` text,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "legal_pages_slug_check" CHECK("slug" IN ('terms', 'privacy', 'cookies', 'data-security', 'refunds', 'acceptable-use', 'integrations', 'contact', 'about', 'disclaimer')),
	CONSTRAINT "legal_pages_check" CHECK(length("title") BETWEEN 1 AND 120 AND length("body") BETWEEN 1 AND 60000)
);
