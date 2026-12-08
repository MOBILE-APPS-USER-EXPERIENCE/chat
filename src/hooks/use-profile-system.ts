import { useEffect, useRef, useState } from "react";

import { profileService, storageEvents } from "../messaging/runtime";
import type { ProfileMetadata } from "../messaging/profileService";

export function useProfileMetadata(userids: readonly string[]): {
  profiles: Record<string, ProfileMetadata | null>;
  loading: boolean;
} {
  const [profiles, setProfiles] = useState<Record<string, ProfileMetadata | null>>({});
  const [loading, setLoading] = useState(true);
  const requestId = useRef(0);
  const key = userids.join("\u0000");

  useEffect(() => {
    let cancelled = false;
    const load = (): void => {
      const id = ++requestId.current;
      void profileService.getMetadataFor(userids).then((rows) => {
        if (cancelled || id !== requestId.current) return;
        setProfiles(rows);
        setLoading(false);
      }).catch(() => {
        if (!cancelled && id === requestId.current) setLoading(false);
      });
    };
    load();
    const unsubscribeChatData = storageEvents.subscribeAnyChatData(load);
    const unsubscribeMessages = storageEvents.subscribeChats(load);
    return () => {
      cancelled = true;
      unsubscribeChatData();
      unsubscribeMessages();
    };
  }, [key, userids]);

  return { profiles, loading };
}

export function useOwnProfile(): {
  profile: ProfileMetadata | null;
  loading: boolean;
} {
  const [profile, setProfile] = useState<ProfileMetadata | null>(null);
  const [loading, setLoading] = useState(true);
  const requestId = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const load = (): void => {
      const id = ++requestId.current;
      void profileService.getOwnMetadata().then((row) => {
        if (cancelled || id !== requestId.current) return;
        setProfile(row);
        setLoading(false);
      }).catch(() => {
        if (!cancelled && id === requestId.current) setLoading(false);
      });
    };
    load();
    const unsubscribe = storageEvents.subscribeAnyChatData(load);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  return { profile, loading };
}

export function profileFallback(userid: string, nickname?: string | null): {
  initials: string;
  nickname: string;
} {
  const name = nickname?.trim();
  if (name) {
    return {
      initials: name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join(""),
      nickname: name,
    };
  }
  return { initials: userid.slice(0, 2).toUpperCase(), nickname: userid };
}
