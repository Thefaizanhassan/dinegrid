-- D-211: customer accounts: the name kept with a verified number, and indexes for a
-- customer's visits and order history.
ALTER TABLE `customers` ADD `name` text;--> statement-breakpoint
CREATE INDEX `guest_sessions_customer_idx` ON `guest_sessions` (`tenant_id`,`customer_id`);--> statement-breakpoint
CREATE INDEX `orders_guest_idx` ON `orders` (`tenant_id`,`guest_session_id`);
