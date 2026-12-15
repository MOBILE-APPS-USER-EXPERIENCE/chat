CREATE TABLE `main_chat_media_events` (
  `server_id` integer PRIMARY KEY NOT NULL,
  `user_hash` text NOT NULL,
  `text` text NOT NULL,
  `photo_id` text,
  `updated_at` integer NOT NULL
);
