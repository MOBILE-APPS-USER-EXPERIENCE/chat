CREATE TABLE `chat_projection` (
	`chat_id` integer PRIMARY KEY NOT NULL,
	`version` integer NOT NULL,
	`up_to_id` integer NOT NULL,
	`members_key` text NOT NULL,
	`display_name` text,
	`last_visible_id` integer,
	`last_text` text,
	`last_author` text,
	`last_time` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade
);
