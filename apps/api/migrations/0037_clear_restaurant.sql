-- Clearing a restaurant (D-230): when a Super Admin finished clearing all its data. A plain added
-- column, no table rebuild.
ALTER TABLE `tenants` ADD `cleared_at` integer;
