CREATE TABLE `attachments` (
	`photo_id` text PRIMARY KEY NOT NULL,
	`content_type` text,
	`base64` text NOT NULL,
	`updated_at` integer NOT NULL
);
