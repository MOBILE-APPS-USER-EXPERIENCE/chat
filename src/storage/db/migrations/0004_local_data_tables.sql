CREATE TABLE `account_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `chat_settings` (
	`chat_id` integer NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`chat_id`, `key`),
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `message_reactions` (
	`chat_id` integer NOT NULL,
	`target` text NOT NULL,
	`userid` text NOT NULL,
	`emoji` text NOT NULL,
	`origin` text DEFAULT 'local' NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`chat_id`, `target`, `userid`, `emoji`),
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "message_reactions_origin_check" CHECK(origin in ('event', 'local'))
);
--> statement-breakpoint
CREATE TABLE `message_tags` (
	`chat_id` integer NOT NULL,
	`target` text NOT NULL,
	`tag_key` text NOT NULL,
	`display` text NOT NULL,
	`origin` text DEFAULT 'local' NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`chat_id`, `target`, `tag_key`),
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "message_tags_origin_check" CHECK(origin in ('event', 'local'))
);
--> statement-breakpoint
CREATE INDEX `message_tags_chat_tag_idx` ON `message_tags` (`chat_id`,`tag_key`);