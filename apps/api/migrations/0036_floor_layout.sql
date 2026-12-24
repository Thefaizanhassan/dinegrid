-- 3D floor view (D-229): where each table stands on its floor plan (0 to 1,000 each way, NULL
-- until arranged), and when the floor was last arranged. Plain added columns, no table rebuild.
ALTER TABLE `dining_tables` ADD `pos_x` integer;--> statement-breakpoint
ALTER TABLE `dining_tables` ADD `pos_y` integer;--> statement-breakpoint
ALTER TABLE `floors` ADD `arranged_at` integer;
