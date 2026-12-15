// This file is required for Expo/React Native SQLite migrations - https://orm.drizzle.team/quick-sqlite/expo

import m0000 from './0000_account-db.sql';
import m0001 from './0001_unread_count.sql';
import m0002 from './0002_app_metadata.sql';
import m0003 from './0003_avatar_cache.sql';
import m0004 from './0004_main_chat_media.sql';
import journal from './meta/_journal.json';

export default {
  journal,
  migrations: {
    m0000,
    m0001,
    m0002,
    m0003,
    m0004
  }
}
