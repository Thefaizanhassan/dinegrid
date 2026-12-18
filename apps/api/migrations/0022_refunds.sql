-- Task 4.7: credit notes and refunds (D-198).
--
-- bills gets credited_minor and refunded_minor, the status cancelled, and a new
-- bills_settlement_check (money kept never passes what credit notes leave of the total;
-- the status follows from the amounts) in place of the old "paid = paid in full" rule.
-- SQLite cannot change a CHECK, so bills is rebuilt, and with it every table that points
-- at it: bill_lines, payments and gateway_orders (D1 always enforces foreign keys, so a
-- parent with referencing rows cannot be dropped). The same method as 0015 and 0018: the
-- copies point at each other's __new_ names, the old tables are dropped children first,
-- and renaming rewrites the references; temporary unique indexes let the copies point at
-- each other until the real ones exist. Data is copied unchanged (nothing credited or
-- refunded yet); gateway_orders also gets a unique (id, tenant_id) for refunds to point
-- at. Then the new tables: credit_note_series, credit_notes and refunds. The generated
-- PRAGMA foreign_keys lines are left out (D1 ignores them).
CREATE TABLE `__new_bills` (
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
	`credited_minor` integer DEFAULT 0 NOT NULL,
	`refunded_minor` integer DEFAULT 0 NOT NULL,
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
	CONSTRAINT "bills_status_check" CHECK("status" IN ('issued', 'paid', 'cancelled')),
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
        AND ("document_kind" = 'bill' OR "tax_minor" > 0)),
	CONSTRAINT "bills_settlement_check" CHECK("paid_minor" BETWEEN 0 AND "total_minor"
        AND "credited_minor" BETWEEN 0 AND "total_minor"
        AND "credited_minor" % 100 = 0
        AND "refunded_minor" BETWEEN 0 AND "paid_minor"
        AND "refunded_minor" % 100 = 0
        AND "paid_minor" - "refunded_minor"
          <= "total_minor" - "credited_minor"
        AND ("status" = 'cancelled')
          = ("credited_minor" > 0 AND "credited_minor" = "total_minor")
        AND ("status" = 'paid') = ("status" <> 'cancelled'
          AND "paid_minor" - "refunded_minor"
            = "total_minor" - "credited_minor")),
	CONSTRAINT "bills_json_check" CHECK(json_valid("tax_breakup") AND json_type("tax_breakup") = 'array'
        AND json_valid("seller") AND json_type("seller") = 'object'),
	CONSTRAINT "bills_time_check" CHECK("issued_at" >= 0 AND "updated_at" >= "issued_at"
        AND "version" >= 1)
);--> statement-breakpoint
CREATE UNIQUE INDEX `__tmp_bills_id_tenant` ON `__new_bills` (`id`,`tenant_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `__tmp_bills_id_branch_tenant` ON `__new_bills` (`id`,`branch_id`,`tenant_id`);--> statement-breakpoint
CREATE TABLE `__new_bill_lines` (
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
	FOREIGN KEY (`bill_id`,`tenant_id`) REFERENCES `__new_bills`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_item_id`,`tenant_id`) REFERENCES `order_items`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "bill_lines_check" CHECK("order_number" >= 1 AND "line_number" >= 1 AND "quantity" >= 1
        AND "unit_price_minor" >= 0
        AND "amount_minor" = "unit_price_minor" * "quantity"
        AND "tax_rate_bps" BETWEEN 0 AND 4000
        AND length("description") >= 1)
);--> statement-breakpoint
CREATE TABLE `__new_payments` (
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
	FOREIGN KEY (`bill_id`,`branch_id`,`tenant_id`) REFERENCES `__new_bills`(`id`,`branch_id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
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
);--> statement-breakpoint
CREATE UNIQUE INDEX `__tmp_payments_id_tenant` ON `__new_payments` (`id`,`tenant_id`);--> statement-breakpoint
CREATE TABLE `__new_gateway_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`bill_id` text NOT NULL,
	`provider` text NOT NULL,
	`provider_order_id` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`status` text NOT NULL,
	`guest_session_id` text,
	`provider_payment_id` text,
	`payment_id` text,
	`created_at` integer NOT NULL,
	`hold_until` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bill_id`,`branch_id`,`tenant_id`) REFERENCES `__new_bills`(`id`,`branch_id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payment_id`,`tenant_id`) REFERENCES `__new_payments`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "gateway_orders_status_check" CHECK("status" IN ('created', 'paid', 'unapplied')),
	CONSTRAINT "gateway_orders_provider_check" CHECK("provider" IN ('razorpay')),
	CONSTRAINT "gateway_orders_check" CHECK("amount_minor" >= 100 AND "amount_minor" % 100 = 0
        AND length("provider_order_id") BETWEEN 6 AND 64
        AND ("status" = 'paid') = ("payment_id" IS NOT NULL)
        AND ("status" = 'created') = ("provider_payment_id" IS NULL)
        AND "created_at" >= 0 AND "hold_until" >= "created_at"
        AND "updated_at" >= "created_at")
);--> statement-breakpoint
INSERT INTO `__new_bills`("id", "tenant_id", "branch_id", "table_id", "dining_session_id", "table_code", "status", "document_kind", "financial_year", "invoice_sequence", "invoice_number", "discount_kind", "discount_bps", "discount_reason", "discount_by_user_id", "service_charge_bps", "service_charge_removed", "subtotal_minor", "discount_minor", "service_charge_minor", "taxable_minor", "cgst_minor", "sgst_minor", "tax_minor", "round_off_minor", "total_minor", "paid_minor", "credited_minor", "refunded_minor", "tax_breakup", "seller", "issued_at", "issued_by_user_id", "version", "updated_at") SELECT "id", "tenant_id", "branch_id", "table_id", "dining_session_id", "table_code", "status", "document_kind", "financial_year", "invoice_sequence", "invoice_number", "discount_kind", "discount_bps", "discount_reason", "discount_by_user_id", "service_charge_bps", "service_charge_removed", "subtotal_minor", "discount_minor", "service_charge_minor", "taxable_minor", "cgst_minor", "sgst_minor", "tax_minor", "round_off_minor", "total_minor", "paid_minor", 0, 0, "tax_breakup", "seller", "issued_at", "issued_by_user_id", "version", "updated_at" FROM `bills`;--> statement-breakpoint
INSERT INTO `__new_bill_lines` SELECT * FROM `bill_lines`;--> statement-breakpoint
INSERT INTO `__new_payments` SELECT * FROM `payments`;--> statement-breakpoint
INSERT INTO `__new_gateway_orders` SELECT * FROM `gateway_orders`;--> statement-breakpoint
DROP TABLE `gateway_orders`;--> statement-breakpoint
DROP TABLE `payments`;--> statement-breakpoint
DROP TABLE `bill_lines`;--> statement-breakpoint
DROP TABLE `bills`;--> statement-breakpoint
ALTER TABLE `__new_bills` RENAME TO `bills`;--> statement-breakpoint
ALTER TABLE `__new_bill_lines` RENAME TO `bill_lines`;--> statement-breakpoint
ALTER TABLE `__new_payments` RENAME TO `payments`;--> statement-breakpoint
ALTER TABLE `__new_gateway_orders` RENAME TO `gateway_orders`;--> statement-breakpoint
CREATE UNIQUE INDEX `bills_id_tenant_unique` ON `bills` (`id`,`tenant_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `bills_id_branch_tenant_unique` ON `bills` (`id`,`branch_id`,`tenant_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `bills_series_unique` ON `bills` (`branch_id`,`financial_year`,`invoice_sequence`);--> statement-breakpoint
CREATE UNIQUE INDEX `bills_number_unique` ON `bills` (`tenant_id`,`financial_year`,`invoice_number`);--> statement-breakpoint
CREATE INDEX `bills_dining_idx` ON `bills` (`tenant_id`,`dining_session_id`,`issued_at`);--> statement-breakpoint
CREATE INDEX `bills_branch_issued_idx` ON `bills` (`tenant_id`,`branch_id`,`issued_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `bill_lines_order_item_unique` ON `bill_lines` (`order_item_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `bill_lines_line_unique` ON `bill_lines` (`bill_id`,`line_number`);--> statement-breakpoint
CREATE UNIQUE INDEX `payments_id_tenant_unique` ON `payments` (`id`,`tenant_id`);--> statement-breakpoint
CREATE INDEX `payments_bill_idx` ON `payments` (`tenant_id`,`bill_id`,`received_at`);--> statement-breakpoint
CREATE INDEX `payments_branch_received_idx` ON `payments` (`tenant_id`,`branch_id`,`received_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `payments_online_reference_unique` ON `payments` (`tenant_id`,`reference`) WHERE "method" = 'online';--> statement-breakpoint
CREATE UNIQUE INDEX `gateway_orders_provider_unique` ON `gateway_orders` (`tenant_id`,`provider_order_id`);--> statement-breakpoint
CREATE INDEX `gateway_orders_bill_idx` ON `gateway_orders` (`tenant_id`,`bill_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `gateway_orders_id_tenant_unique` ON `gateway_orders` (`id`,`tenant_id`);--> statement-breakpoint
DROP INDEX `__tmp_bills_id_tenant`;--> statement-breakpoint
DROP INDEX `__tmp_bills_id_branch_tenant`;--> statement-breakpoint
DROP INDEX `__tmp_payments_id_tenant`;--> statement-breakpoint
CREATE TABLE `credit_note_series` (
	`branch_id` text NOT NULL,
	`tenant_id` text NOT NULL,
	`financial_year` text NOT NULL,
	`last_number` integer NOT NULL,
	PRIMARY KEY(`branch_id`, `financial_year`),
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`branch_id`,`tenant_id`) REFERENCES `branches`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "credit_note_series_check" CHECK("last_number" >= 1
        AND "financial_year" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]')
);--> statement-breakpoint
CREATE TABLE `credit_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`bill_id` text NOT NULL,
	`financial_year` text NOT NULL,
	`sequence` integer NOT NULL,
	`number` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`taxable_minor` integer NOT NULL,
	`cgst_minor` integer NOT NULL,
	`sgst_minor` integer NOT NULL,
	`reason` text NOT NULL,
	`issued_at` integer NOT NULL,
	`issued_by_user_id` text NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`issued_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bill_id`,`branch_id`,`tenant_id`) REFERENCES `bills`(`id`,`branch_id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "credit_notes_check" CHECK("sequence" >= 1
        AND "financial_year" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'
        AND length("number") BETWEEN 4 AND 16
        AND "number" GLOB '*/C' || "sequence"
        AND "amount_minor" >= 100 AND "amount_minor" % 100 = 0
        AND "cgst_minor" >= 0 AND "sgst_minor" >= 0
        AND "taxable_minor" = "amount_minor" - "cgst_minor" - "sgst_minor"
        AND length("reason")
          BETWEEN 3 AND 200
        AND "issued_at" >= 0)
);--> statement-breakpoint
CREATE TABLE `refunds` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`branch_id` text NOT NULL,
	`bill_id` text NOT NULL,
	`payment_id` text,
	`gateway_order_id` text,
	`credit_note_id` text,
	`method` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`status` text NOT NULL,
	`reference` text,
	`reason` text NOT NULL,
	`failure` text,
	`created_at` integer NOT NULL,
	`created_by_user_id` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bill_id`,`branch_id`,`tenant_id`) REFERENCES `bills`(`id`,`branch_id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payment_id`,`tenant_id`) REFERENCES `payments`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`gateway_order_id`,`tenant_id`) REFERENCES `gateway_orders`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`credit_note_id`,`tenant_id`) REFERENCES `credit_notes`(`id`,`tenant_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "refunds_method_check" CHECK("method" IN ('cash', 'card', 'upi', 'online')),
	CONSTRAINT "refunds_status_check" CHECK("status" IN ('pending', 'processed', 'failed')),
	CONSTRAINT "refunds_check" CHECK(("payment_id" IS NULL) <> ("gateway_order_id" IS NULL)
        AND ("gateway_order_id" IS NULL OR ("method" = 'online'
          AND "credit_note_id" IS NULL))
        AND ("method" = 'online' OR "status" = 'processed')
        AND ("payment_id" IS NULL
          OR ("status" = 'processed') = ("credit_note_id" IS NOT NULL))
        AND ("status" = 'failed') = ("failure" IS NOT NULL)
        AND ("method" <> 'cash' OR "reference" IS NULL)
        AND ("reference" IS NULL OR length("reference") BETWEEN 4 AND 64)
        AND ("failure" IS NULL OR length("failure") BETWEEN 1 AND 300)
        AND "amount_minor" >= 100 AND "amount_minor" % 100 = 0
        AND length("reason")
          BETWEEN 3 AND 200
        AND "created_at" >= 0 AND "updated_at" >= "created_at")
);--> statement-breakpoint
CREATE UNIQUE INDEX `credit_notes_id_tenant_unique` ON `credit_notes` (`id`,`tenant_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `credit_notes_series_unique` ON `credit_notes` (`branch_id`,`financial_year`,`sequence`);--> statement-breakpoint
CREATE UNIQUE INDEX `credit_notes_number_unique` ON `credit_notes` (`tenant_id`,`financial_year`,`number`);--> statement-breakpoint
CREATE INDEX `credit_notes_bill_idx` ON `credit_notes` (`tenant_id`,`bill_id`,`issued_at`);--> statement-breakpoint
CREATE INDEX `refunds_bill_idx` ON `refunds` (`tenant_id`,`bill_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `refunds_payment_idx` ON `refunds` (`tenant_id`,`payment_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `refunds_gateway_order_unique` ON `refunds` (`tenant_id`,`gateway_order_id`) WHERE "gateway_order_id" IS NOT NULL AND "status" <> 'failed';--> statement-breakpoint
CREATE UNIQUE INDEX `refunds_online_reference_unique` ON `refunds` (`tenant_id`,`reference`) WHERE "method" = 'online' AND "reference" IS NOT NULL;
