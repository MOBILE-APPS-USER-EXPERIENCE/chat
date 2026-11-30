// This file is required for Expo/React Native SQLite migrations - https://orm.drizzle.team/quick-sqlite/expo

import journal from './meta/_journal.json';
import m0000 from './0000_account-db.sql';
import m0001 from './0001_outbox.sql';
import m0002 from './0002_sent_at.sql';
import m0003 from './0003_chat_gone_at.sql';
import m0004 from './0004_local_data_tables.sql';
import m0005 from './0005_chat_strict_upgrade.sql';
import m0006 from './0006_chat_projection.sql';

  export default {
    journal,
    migrations: {
      m0000,
m0001,
m0002,
m0003,
m0004,
m0005,
m0006
    }
  }
  