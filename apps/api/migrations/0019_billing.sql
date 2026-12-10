-- Task 4.2/4.3: billing settings, bills, bill lines and invoice series (D-186 to D-191).
-- New tables only; nothing existing changes.

CREATE TABLE `bill_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`bill_id` text NOT NULL,
	`order_item_id` text NOT NULL,
	`order_number` integer NOT NULL,
	`line_number` integer NOT NULL,
	`description` text NOT NULL,
	`quantity` integer NOT NULL,
	`unit_price_minor` integer NOT NULL,
	`amount_minor` integer NOT NULL,
	`tax_rate_bps` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bill_id`,`tenant_id`) REFERENCES `bills`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_item_id`,`tenant_id`) REFERENCES `order_items`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "bill_lines_check" CHECK("order_number" >= 1 AND "line_number" >= 1 AND "quantity" >= 1
        AND "unit_price_minor" >= 0
        AND "amount_minor" = "unit_price_minor" * "quantity"
        AND "tax_rate_bps" BETWEEN 0 AND 4000
        AND length("description") >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bill_lines_order_item_unique` ON `bill_lines` (`order_item_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `bill_lines_line_unique` ON `bill_lines` (`bill_id`,`line_number`);--> statement-breakpoint
CREATE TABLE `billing_settings` (
	`tenant_id` text PRIMARY KEY NOT NULL,
	`gst_enabled` integer NOT NULL,
	`gst_rate_bps` integer NOT NULL,
	`service_charge_enabled` integer NOT NULL,
	`service_charge_bps` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by_user_id` text NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "billing_settings_check" CHECK("gst_enabled" IN (0, 1) AND "service_charge_enabled" IN (0, 1)
        AND "gst_rate_bps" BETWEEN 0 AND 4000
        AND "gst_rate_bps" % 25 = 0
        AND "service_charge_bps" BETWEEN 0 AND 2000
        AND "service_charge_bps" % 25 = 0
        AND ("gst_enabled" = 0 OR "gst_rate_bps" > 0)
        AND ("service_charge_enabled" = 0 OR "service_charge_bps" > 0)
        AND "version" >= 1 AND "updated_at" >= 0)
);
--> statement-breakpoint
CREATE TABLE `bills` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`table_id` text NOT NULL,
	`dining_session_id` text NOT NULL,
	`table_code` text NOT NULL,
	`status` text NOT NULL,
	`document_kind` text NOT NULL,
	`financial_year` text NOT NULL,
	`invoice_sequence` integer NOT NULL,
	`invoice_number` text NOT NULL,
	`discount_kind` text,
	`discount_bps` integer,
	`discount_reason` text,
	`discount_by_user_id` text,
	`service_charge_bps` integer NOT NULL,
	`service_charge_removed` integer NOT NULL,
	`subtotal_minor` integer NOT NULL,
	`discount_minor` integer NOT NULL,
	`service_charge_minor` integer NOT NULL,
	`taxable_minor` integer NOT NULL,
	`cgst_minor` integer NOT NULL,
	`sgst_minor` integer NOT NULL,
	`tax_minor` integer NOT NULL,
	`round_off_minor` integer NOT NULL,
	`total_minor` integer NOT NULL,
	`paid_minor` integer DEFAULT 0 NOT NULL,
	`tax_breakup` text NOT NULL,
	`seller` text NOT NULL,
	`issued_at` integer NOT NULL,
	`issued_by_user_id` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`discount_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`issued_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`dining_session_id`,`table_id`,`branch_id`,`tenant_id`) REFERENCES `dining_sessions`(`id`,`table_id`,`branch_id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "bills_status_check" CHECK("status" IN ('issued', 'paid')),
	CONSTRAINT "bills_document_kind_check" CHECK("document_kind" IN ('tax_invoice', 'bill')),
	CONSTRAINT "bills_invoice_check" CHECK("invoice_sequence" >= 1
        AND "financial_year" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'
        AND length("invoice_number") BETWEEN 3 AND 16
        AND "invoice_number" GLOB '*/' || "invoice_sequence"
        AND length("table_code") >= 1),
	CONSTRAINT "bills_discount_check" CHECK(("discount_kind" IS NULL) = ("discount_reason" IS NULL)
        AND ("discount_kind" IS NULL) = ("discount_by_user_id" IS NULL)
        AND ("discount_kind" IS NULL OR "discount_kind" IN ('percent', 'amount'))
        AND ("discount_kind" = 'percent') = ("discount_bps" IS NOT NULL)
        AND ("discount_bps" IS NULL OR "discount_bps" BETWEEN 1 AND 10000)
        AND ("discount_reason" IS NULL
          OR length("discount_reason") BETWEEN 3 AND 200)
        AND ("discount_kind" IS NOT NULL OR "discount_minor" = 0)),
	CONSTRAINT "bills_amounts_check" CHECK("subtotal_minor" >= 0
        AND "discount_minor" BETWEEN 0 AND "subtotal_minor"
        AND "service_charge_bps" BETWEEN 0 AND 2000
        AND "service_charge_removed" IN (0, 1)
        AND "service_charge_minor" >= 0
        AND ("service_charge_removed" = 0 OR "service_charge_minor" = 0)
        AND "taxable_minor"
          = "subtotal_minor" - "discount_minor" + "service_charge_minor"
        AND "cgst_minor" >= 0 AND "sgst_minor" >= 0
        AND "tax_minor" = "cgst_minor" + "sgst_minor"
        AND "round_off_minor" BETWEEN -49 AND 50
        AND "total_minor" = "taxable_minor" + "tax_minor" + "round_off_minor"
        AND "total_minor" % 100 = 0
        AND "paid_minor" BETWEEN 0 AND "total_minor"
        AND ("status" = 'paid') = ("paid_minor" = "total_minor")
        AND ("document_kind" = 'bill' OR "tax_minor" > 0)),
	CONSTRAINT "bills_json_check" CHECK(json_valid("tax_breakup") AND json_type("tax_breakup") = 'array'
        AND json_valid("seller") AND json_type("seller") = 'object'),
	CONSTRAINT "bills_time_check" CHECK("issued_at" >= 0 AND "updated_at" >= "issued_at"
        AND "version" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bills_id_tenant_unique` ON `bills` (`id`,`tenant_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `bills_series_unique` ON `bills` (`branch_id`,`financial_year`,`invoice_sequence`);--> statement-breakpoint
CREATE UNIQUE INDEX `bills_number_unique` ON `bills` (`tenant_id`,`financial_year`,`invoice_number`);--> statement-breakpoint
CREATE INDEX `bills_dining_idx` ON `bills` (`tenant_id`,`dining_session_id`,`issued_at`);--> statement-breakpoint
CREATE INDEX `bills_branch_issued_idx` ON `bills` (`tenant_id`,`branch_id`,`issued_at`);--> statement-breakpoint
CREATE TABLE `invoice_series` (
	`branch_id` text NOT NULL,
	`tenant_id` text NOT NULL,
	`financial_year` text NOT NULL,
	`last_number` integer NOT NULL,
	PRIMARY KEY(`branch_id`, `financial_year`),
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`branch_id`,`tenant_id`) REFERENCES `branches`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "invoice_series_check" CHECK("last_number" >= 1
        AND "financial_year" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]')
);
