CREATE TABLE `running_costs` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`category` text NOT NULL,
	`name` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`from_month` text NOT NULL,
	`to_month` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`branch_id`,`tenant_id`) REFERENCES `branches`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "running_costs_category_check" CHECK("category" IN ('rent', 'salaries', 'utilities', 'marketing', 'maintenance', 'other')),
	CONSTRAINT "running_costs_check" CHECK(length("name") BETWEEN 2 AND 60
        AND "amount_minor" > 0 AND "version" >= 1
        AND "from_month" GLOB '20[0-9][0-9]-[01][0-9]'
        AND ("to_month" IS NULL OR ("to_month" GLOB '20[0-9][0-9]-[01][0-9]'
          AND "to_month" >= "from_month")))
);
--> statement-breakpoint
CREATE INDEX `running_costs_branch_idx` ON `running_costs` (`tenant_id`,`branch_id`);--> statement-breakpoint
CREATE TABLE `staff_shifts` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`membership_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`via_duty` integer NOT NULL,
	`corrected_by_user_id` text,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`corrected_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`membership_id`,`tenant_id`) REFERENCES `memberships`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`branch_id`,`tenant_id`) REFERENCES `branches`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "staff_shifts_check" CHECK(("ended_at" IS NULL OR "ended_at" >= "started_at")
        AND "via_duty" IN (0, 1) AND "version" >= 1)
);
--> statement-breakpoint
CREATE INDEX `staff_shifts_branch_idx` ON `staff_shifts` (`tenant_id`,`branch_id`,`started_at`);--> statement-breakpoint
CREATE INDEX `staff_shifts_member_idx` ON `staff_shifts` (`tenant_id`,`membership_id`,`started_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `staff_shifts_open_unique` ON `staff_shifts` (`membership_id`) WHERE ended_at IS NULL;--> statement-breakpoint
CREATE INDEX `orders_branch_decided_idx` ON `orders` (`tenant_id`,`branch_id`,`decided_at`);--> statement-breakpoint
-- Phase 7 (D-243): whoever is on duty when this runs has a shift under way, one per person.
INSERT INTO `staff_shifts` (`id`, `tenant_id`, `membership_id`, `branch_id`, `started_at`, `via_duty`, `version`)
SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-8' || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
  d.`tenant_id`, d.`membership_id`, d.`branch_id`, d.`since`, 1, 1
FROM `staff_duty` d
WHERE NOT EXISTS (
  SELECT 1 FROM `staff_duty` e
  WHERE e.`membership_id` = d.`membership_id`
    AND (e.`since` < d.`since` OR (e.`since` = d.`since` AND e.`branch_id` < d.`branch_id`))
);
