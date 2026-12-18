-- D-214: a customer's own setting, kept with their verified number.
ALTER TABLE `customers` ADD `prefers_veg` integer DEFAULT false NOT NULL;