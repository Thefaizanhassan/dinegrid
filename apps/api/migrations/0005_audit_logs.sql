CREATE TABLE `audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text,
	`actor_user_id` text,
	`action` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`data` text NOT NULL,
	`ip` text,
	`request_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "audit_logs_action_check" CHECK(length("action") BETWEEN 3 AND 64 AND "action" GLOB '[a-z]*.[a-z]*'
        AND "action" NOT GLOB '*[^a-z_.]*'),
	CONSTRAINT "audit_logs_entity_type_check" CHECK(length("entity_type") BETWEEN 1 AND 32 AND "entity_type" NOT GLOB '*[^a-z_]*'),
	CONSTRAINT "audit_logs_data_check" CHECK(json_valid("data") AND json_type("data") = 'object')
);
--> statement-breakpoint
CREATE INDEX `audit_logs_tenant_idx` ON `audit_logs` (`tenant_id`,`id`);--> statement-breakpoint
CREATE INDEX `audit_logs_entity_idx` ON `audit_logs` (`entity_id`,`id`);--> statement-breakpoint
CREATE INDEX `audit_logs_actor_idx` ON `audit_logs` (`actor_user_id`,`id`);