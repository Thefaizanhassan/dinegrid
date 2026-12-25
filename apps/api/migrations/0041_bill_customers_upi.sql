ALTER TABLE `dining_sessions` ADD `customer_name` text;--> statement-breakpoint
ALTER TABLE `dining_sessions` ADD `customer_phone` text;--> statement-breakpoint
ALTER TABLE `branch_settings` ADD `upi_qr_on_bills` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `billing_settings` ADD `upi_id` text;--> statement-breakpoint
ALTER TABLE `billing_settings` ADD `upi_payee_name` text;--> statement-breakpoint
ALTER TABLE `bills` ADD `customer_name` text;--> statement-breakpoint
ALTER TABLE `bills` ADD `customer_phone` text;