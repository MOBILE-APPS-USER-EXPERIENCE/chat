import { useEffect, useRef, useState } from "react";

import { adminService, storageEvents } from "../messaging/runtime";

export function useAdminState(userid?: string): {
  isAdmin: boolean;
  isOwner: boolean;
  admins: { userid: string; isOwner: boolean }[];
  loading: boolean;
} {
  const [isAdmin, setIsAdmin] = useState(false);
  const [isOwner, setIsOwner] = useState(false);
  const [admins, setAdmins] = useState<{ userid: string; isOwner: boolean }[]>([]);
  const [loading, setLoading] = useState(true);
  const requestId = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const load = (): void => {
      const id = ++requestId.current;
      void Promise.all([
        adminService.isAdmin(userid),
        adminService.isOwner(userid),
        adminService.getAdmins(),
      ]).then(([admin, owner, rows]) => {
        if (cancelled || id !== requestId.current) return;
        setIsAdmin(admin);
        setIsOwner(owner);
        setAdmins(rows);
        setLoading(false);
      }).catch(() => {
        if (!cancelled && id === requestId.current) setLoading(false);
      });
    };
    load();
    const unsubscribeChatData = storageEvents.subscribeAnyChatData(load);
    const unsubscribeChats = storageEvents.subscribeChats(load);
    return () => {
      cancelled = true;
      unsubscribeChatData();
      unsubscribeChats();
    };
  }, [userid]);

  return { isAdmin, isOwner, admins, loading };
}
