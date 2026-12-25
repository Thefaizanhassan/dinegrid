ALTER TABLE `branch_settings` ADD `location_ordering` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `branch_settings` ADD `latitude_e6` integer;--> statement-breakpoint
ALTER TABLE `branch_settings` ADD `longitude_e6` integer;--> statement-breakpoint
ALTER TABLE `branch_settings` ADD `order_radius_m` integer DEFAULT 200 NOT NULL;