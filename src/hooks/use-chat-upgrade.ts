import { useEffect, useState } from "react";

import { storageEvents, syncRuntime } from "../messaging/runtime";

/**
 * True while the chat is being turned into a strict chat (ADR-007 section 3). The upgrade runs
 * automatically in the sync runtime, so the screen only has to disable the composer and explain
 * why. Subscribes to the chat list: the runtime emits it when the flag is set and cleared, and
 * again when the upgrade is stored.
 */
export function useChatUpgrade(chatId: number): { upgrading: boolean } {
  const [upgrading, setUpgrading] = useState(() => syncRuntime.isUpgrading(chatId));

  useEffect(() => {
    const read = (): void => setUpgrading(syncRuntime.isUpgrading(chatId));
    read();
    const unsubscribe = storageEvents.subscribeChats(read);
    return unsubscribe;
  }, [chatId]);

  return { upgrading };
}
