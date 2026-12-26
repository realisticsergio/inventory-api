CREATE TABLE `movements` (
	`id` integer PRIMARY KEY NOT NULL,
	`item_id` integer NOT NULL,
	`type` text NOT NULL,
	`quantity` integer NOT NULL,
	`worker_id` integer NOT NULL,
	`recorded_at` integer NOT NULL,
	`comment` text,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`worker_id`) REFERENCES `workers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `movements_item_id_index` ON `movements` (`item_id`);