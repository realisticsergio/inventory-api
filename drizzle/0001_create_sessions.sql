CREATE TABLE `sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`worker_id` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`worker_id`) REFERENCES `workers`(`id`) ON UPDATE no action ON DELETE no action
);
