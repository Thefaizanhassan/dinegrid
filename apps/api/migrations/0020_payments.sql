-- Task 4.4 and 4.6: payments against issued bills (cash, card, UPI; several per bill).
-- New table and one new index on bills; no data changes.
CREATE UNIQUE INDEX `bills_id_branch_tenant_unique` ON `bills` (`id`,`branch_id`,`tenant_id`);--> statement-breakpoint
CREATE TABLE `payments` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`bill_id` text NOT NULL,
	`method` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`tendered_minor` integer,
	`change_minor` integer,
	`reference` text,
	`payer_label` text,
	`received_at` integer NOT NULL,
	`received_by_user_id` text,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`received_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bill_id`,`branch_id`,`tenant_id`) REFERENCES `bills`(`id`,`branch_id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "payments_method_check" CHECK("method" IN ('cash', 'card', 'upi', 'online')),
	CONSTRAINT "payments_amount_check" CHECK("amount_minor" >= 100 AND "amount_minor" % 100 = 0
        AND ("method" = 'cash') = ("tendered_minor" IS NOT NULL)
        AND ("tendered_minor" IS NULL) = ("change_minor" IS NULL)
        AND ("tendered_minor" IS NULL OR ("tendered_minor" % 100 = 0
          AND "change_minor" = "tendered_minor" - "amount_minor"
          AND "change_minor" BETWEEN 0 AND 199999))),
	CONSTRAINT "payments_text_check" CHECK(("method" = 'cash') = ("reference" IS NULL)
        AND ("reference" IS NULL OR (length("reference")
          BETWEEN 4 AND 40
          AND NOT (length(replace(replace("reference", ' ', ''), '-', '')) >= 13
            AND substr(replace(replace("reference", ' ', ''), '-', ''), 1, 13)
              NOT GLOB '*[^0-9]*')))
        AND ("payer_label" IS NULL
          OR length("payer_label") BETWEEN 1 AND 40)),
	CONSTRAINT "payments_time_check" CHECK("received_at" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payments_id_tenant_unique` ON `payments` (`id`,`tenant_id`);--> statement-breakpoint
CREATE INDEX `payments_bill_idx` ON `payments` (`tenant_id`,`bill_id`,`received_at`);--> statement-breakpoint
CREATE INDEX `payments_branch_received_idx` ON `payments` (`tenant_id`,`branch_id`,`received_at`);