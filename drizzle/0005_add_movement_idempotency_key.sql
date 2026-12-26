ALTER TABLE `movements` ADD `idempotency_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `movements_worker_id_idempotency_key_unique` ON `movements` (`worker_id`,`idempotency_key`);