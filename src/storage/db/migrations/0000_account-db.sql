CREATE TABLE `account_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `chat_members` (
	`chat_id` integer NOT NULL,
	`userid` text NOT NULL,
	`role` text NOT NULL,
	PRIMARY KEY(`chat_id`, `userid`),
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "chat_members_role_check" CHECK(role in ('owner', 'member', 'invited'))
);
--> statement-breakpoint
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
CREATE TABLE `chats` (
	`id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`visibility` text NOT NULL,
	`directchat` integer DEFAULT false NOT NULL,
	`role` text NOT NULL,
	`joined` integer NOT NULL,
	`owner_userid` text,
	`first_seen_at` integer NOT NULL,
	`missing_since` integer,
	`gone_at` integer,
	`synced_at` integer NOT NULL,
	`polled_up_to` integer DEFAULT 0 NOT NULL,
	`last_polled_at` integer,
	CONSTRAINT "chats_visibility_check" CHECK(visibility in ('public', 'private')),
	CONSTRAINT "chats_role_check" CHECK(role in ('owner', 'member', 'invited', 'admin', 'none'))
);
--> statement-breakpoint
CREATE TABLE `message_reactions` (
	`chat_id` integer NOT NULL,
	`target` text NOT NULL,
	`userid` text NOT NULL,
	`emoji` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`chat_id`, `target`, `userid`, `emoji`),
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `message_tags` (
	`chat_id` integer NOT NULL,
	`target` text NOT NULL,
	`tag_key` text NOT NULL,
	`display` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`chat_id`, `target`, `tag_key`),
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `message_tags_chat_tag_idx` ON `message_tags` (`chat_id`,`tag_key`);--> statement-breakpoint
CREATE TABLE `outbox` (
	`client_message_id` text PRIMARY KEY NOT NULL,
	`chat_id` integer NOT NULL,
	`text` text,
	`photo_uri` text,
	`file_uri` text,
	`position` text,
	`important` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_retry_at` integer,
	`last_error` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "outbox_status_check" CHECK(status in ('pending', 'sending', 'failed'))
);
--> statement-breakpoint
CREATE INDEX `outbox_status_next_retry_idx` ON `outbox` (`status`,`next_retry_at`);--> statement-breakpoint
CREATE TABLE `profiles` (
	`userid` text PRIMARY KEY NOT NULL,
	`hash` text NOT NULL,
	`nickname` text,
	`fullname` text,
	`fetched_at` integer NOT NULL,
	`missing_since` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `profiles_hash_unique` ON `profiles` (`hash`);--> statement-breakpoint
CREATE TABLE `raw_messages` (
	`chat_id` integer NOT NULL,
	`id` integer NOT NULL,
	`userid` text NOT NULL,
	`user_nick` text,
	`user_fullname` text,
	`user_hash` text,
	`server_time` text,
	`important` integer DEFAULT false NOT NULL,
	`text` text,
	`photo_id` text,
	`file_id` text,
	`position` text,
	`sent_at` integer,
	`received_at` integer NOT NULL,
	PRIMARY KEY(`chat_id`, `id`),
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade
);
