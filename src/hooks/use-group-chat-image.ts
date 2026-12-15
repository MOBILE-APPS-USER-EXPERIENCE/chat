import { useEffect, useState } from "react";

import { groupImageOwner, latestGroupImage } from "@/messaging/groupChatImage";
import { storageEvents, syncRuntime } from "@/messaging/runtime";
import { useSession } from "@/session";
import type { ChatRow } from "@/storage/types";
import { useSharedPhoto } from "./use-shared-images";

export function useGroupChatImage(chat: ChatRow | null): string | undefined {
  const session = useSession();
  const accountId = session.status === "signed_in" ? session.account.id : undefined;
  const chatId = chat?.id;
  const owner = groupImageOwner(chat);
  const [state, setState] = useState<{ accountId: string; chatId: number; owner: string; photoId?: string }>();

  useEffect(() => {
    if (accountId === undefined || chatId === undefined || owner === undefined) return;
    let active = true;
    let requestId = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    function load() {
      if (accountId === undefined || chatId === undefined || owner === undefined) return;
      const storage = syncRuntime.getAccountStorage(accountId);
      if (!storage) {
        if (active && retry === undefined) retry = setTimeout(() => { retry = undefined; load(); }, 200);
        return;
      }
      const current = ++requestId;
      void storage.messages.listPhotoMessages(chatId, owner).then((rows) => {
        if (active && current === requestId && syncRuntime.getAccountStorage() === storage) {
          setState({ accountId, chatId, owner, photoId: latestGroupImage(rows, owner) });
        }
      }).catch(() => {
        // Keep the last known photo on a storage error. A later sync can refresh it.
      });
    }

    load();
    const unsubscribeMessages = storageEvents.subscribeMessages(chatId, load);
    const unsubscribeChats = storageEvents.subscribeChats(load);
    return () => {
      active = false;
      clearTimeout(retry);
      unsubscribeMessages();
      unsubscribeChats();
    };
  }, [accountId, chatId, owner]);

  const photoId = state?.chatId === chatId && state?.owner === owner && state?.accountId === accountId
    ? state?.photoId : undefined;
  return useSharedPhoto(photoId);
}
