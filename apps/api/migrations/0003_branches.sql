CREATE TABLE `branches` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`name` text NOT NULL,
	`code` text NOT NULL,
	`address_line1` text NOT NULL,
	`address_line2` text,
	`city` text NOT NULL,
	`state_code` text NOT NULL,
	`postal_code` text NOT NULL,
	`phone_e164` text,
	`gstin` text,
	`status` text NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "branches_name_check" CHECK(length(trim("name")) BETWEEN 1 AND 120),
	CONSTRAINT "branches_code_check" CHECK(length("code") BETWEEN 2 AND 16
        AND "code" NOT GLOB '*[^A-Z0-9-]*'
        AND "code" NOT GLOB '-*'
        AND "code" NOT GLOB '*-'
        AND "code" NOT GLOB '*--*'),
	CONSTRAINT "branches_address_check" CHECK(length(trim("address_line1")) BETWEEN 1 AND 200
        AND ("address_line2" IS NULL OR length("address_line2") BETWEEN 1 AND 200)
        AND length(trim("city")) BETWEEN 1 AND 100),
	CONSTRAINT "branches_state_code_check" CHECK("state_code" IN ('01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '26', '27', '29', '30', '31', '32', '33', '34', '35', '36', '37', '38', '97')),
	CONSTRAINT "branches_postal_code_check" CHECK("postal_code" GLOB '[1-9][0-9][0-9][0-9][0-9][0-9]'),
	CONSTRAINT "branches_phone_check" CHECK("phone_e164" IS NULL OR ("phone_e164" GLOB '+[1-9]*' AND "phone_e164" NOT GLOB '+*[^0-9]*' AND length("phone_e164") BETWEEN 8 AND 16)),
	CONSTRAINT "branches_gstin_check" CHECK("gstin" IS NULL OR (
        length("gstin") = 15
        AND substr("gstin", 1, 2) = "state_code"
        AND substr("gstin", 3, 5) GLOB '[A-Z][A-Z][A-Z][A-Z][A-Z]'
        AND substr("gstin", 8, 4) GLOB '[0-9][0-9][0-9][0-9]'
        AND substr("gstin", 12, 1) GLOB '[A-Z]'
        AND substr("gstin", 13, 1) GLOB '[1-9A-Z]'
        AND substr("gstin", 14, 1) = 'Z'
        AND substr("gstin", 15, 1) GLOB '[0-9A-Z]')),
	CONSTRAINT "branches_status_check" CHECK("status" IN ('active', 'archived')),
	CONSTRAINT "branches_archived_check" CHECK(("status" = 'archived') = ("archived_at" IS NOT NULL)),
	CONSTRAINT "branches_timestamps_check" CHECK("updated_at" >= "created_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `branches_tenant_code_unique` ON `branches` (`tenant_id`,`code`);--> statement-breakpoint
CREATE INDEX `branches_tenant_status_idx` ON `branches` (`tenant_id`,`status`);