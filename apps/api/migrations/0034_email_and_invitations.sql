-- Owner requests, Phase 3 (D-227): email verification and the new staff invitation.
-- - users.email_verified_at: when the person proved they own their email. Every account that
--   exists now is marked verified (created_at), so nobody is locked out on deploy.
-- - email_verification_tokens: one-time links, only the token's SHA-256 kept, 30 minutes.
-- - invitations rebuilt: the person's name and mobile number; email becomes optional. Old
--   invitations get a name from their email's first part and no mobile number. The
--   generated PRAGMA foreign_keys lines are left out (D1 ignores them); no table refers to
--   invitations, so the plain copy-drop-rename works.
CREATE TABLE `email_verification_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`email` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "email_verification_tokens_check" CHECK("expires_at" > "created_at" AND "email" = lower("email"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `email_verification_tokens_token_hash_unique` ON `email_verification_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `email_verification_tokens_user_idx` ON `email_verification_tokens` (`user_id`);--> statement-breakpoint
CREATE TABLE `__new_invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`name` text NOT NULL,
	`phone_e164` text,
	`email` text,
	`role` text NOT NULL,
	`all_branches` integer NOT NULL,
	`branch_ids` text NOT NULL,
	`token_hash` text NOT NULL,
	`invited_by_user_id` text NOT NULL,
	`status` text NOT NULL,
	`expires_at` integer NOT NULL,
	`accepted_at` integer,
	`accepted_by_user_id` text,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`invited_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`accepted_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "invitations_email_check" CHECK("email" IS NULL OR ("email" = lower("email") AND length("email") BETWEEN 3 AND 254 AND "email" LIKE '%_@_%')),
	CONSTRAINT "invitations_person_check" CHECK(length(trim("name")) BETWEEN 1 AND 120
        AND ("phone_e164" IS NULL OR ("phone_e164" GLOB '+[1-9]*' AND "phone_e164" NOT GLOB '+*[^0-9]*' AND length("phone_e164") BETWEEN 8 AND 16))
        AND ("email" IS NOT NULL OR "phone_e164" IS NOT NULL)),
	CONSTRAINT "invitations_role_check" CHECK("role" IN ('owner', 'restaurant_manager', 'branch_manager', 'counter', 'waiter', 'kitchen_manager', 'kitchen_staff', 'accountant') AND "role" <> 'owner'),
	CONSTRAINT "invitations_status_check" CHECK("status" IN ('pending', 'accepted', 'revoked')),
	CONSTRAINT "invitations_scope_check" CHECK("all_branches" IN (0, 1) AND json_valid("branch_ids")
        AND json_type("branch_ids") = 'array'
        AND ("all_branches" = 0) = (json_array_length("branch_ids") > 0)),
	CONSTRAINT "invitations_accepted_check" CHECK(("status" = 'accepted') = ("accepted_at" IS NOT NULL AND "accepted_by_user_id" IS NOT NULL)),
	CONSTRAINT "invitations_revoked_check" CHECK(("status" = 'revoked') = ("revoked_at" IS NOT NULL)),
	CONSTRAINT "invitations_expiry_check" CHECK("expires_at" > "created_at"),
	CONSTRAINT "invitations_timestamps_check" CHECK("updated_at" >= "created_at")
);
--> statement-breakpoint
INSERT INTO `__new_invitations`("id", "tenant_id", "name", "phone_e164", "email", "role", "all_branches", "branch_ids", "token_hash", "invited_by_user_id", "status", "expires_at", "accepted_at", "accepted_by_user_id", "revoked_at", "created_at", "updated_at") SELECT "id", "tenant_id", substr("email", 1, instr("email", '@') - 1), NULL, "email", "role", "all_branches", "branch_ids", "token_hash", "invited_by_user_id", "status", "expires_at", "accepted_at", "accepted_by_user_id", "revoked_at", "created_at", "updated_at" FROM `invitations`;--> statement-breakpoint
DROP TABLE `invitations`;--> statement-breakpoint
ALTER TABLE `__new_invitations` RENAME TO `invitations`;--> statement-breakpoint
CREATE UNIQUE INDEX `invitations_token_hash_unique` ON `invitations` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `invitations_pending_email_unique` ON `invitations` (`tenant_id`,`email`) WHERE "status" = 'pending' AND "email" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `invitations_pending_phone_unique` ON `invitations` (`tenant_id`,`phone_e164`) WHERE "status" = 'pending' AND "phone_e164" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `invitations_tenant_status_idx` ON `invitations` (`tenant_id`,`status`);--> statement-breakpoint
ALTER TABLE `users` ADD `email_verified_at` integer;--> statement-breakpoint
-- Accounts made before verification existed count as verified: live restaurants and their
-- staff are not locked out when this ships (D-227).
UPDATE `users` SET `email_verified_at` = `created_at`;