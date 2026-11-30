import type { ChatRow } from "../storage/types";
import { chatTitle } from "./chat-actions";
import type { StudyModule } from "./learning-status";
import {
  isSameProgress,
  parseStudyRoomName,
  studyRoomTitle,
  type StudyRoomInfo,
} from "./study-room-name";

export type StudyRoom = {
  chat: ChatRow;
  info: StudyRoomInfo;
  title: string;
  sameProgress: boolean;
};

/**
 * Public study rooms for one module, rooms with the same progress first, then newest first.
 * Joined rooms are kept (shown with "Öffnen"); direct chats, the main chat, chats that
 * disappeared from the server and deleted chats are left out.
 */
export function selectStudyRooms(
  chats: readonly ChatRow[],
  module: StudyModule,
  myProgress: string,
): StudyRoom[] {
  const rooms: StudyRoom[] = [];
  for (const chat of chats) {
    if (
      chat.visibility !== "public" ||
      chat.directchat ||
      chat.id === 0 ||
      chat.missingSince !== null ||
      chat.goneAt !== null
    ) {
      continue;
    }
    // A strict chat stores its envelope header inside the server-side name, so the study-room
    // convention lives in the display name (`chatTitle`), not in the raw name.
    const info = parseStudyRoomName(chatTitle(chat));
    if (info === null || info.module !== module) continue;
    rooms.push({
      chat,
      info,
      title: studyRoomTitle(info),
      sameProgress: isSameProgress(info.progress, myProgress),
    });
  }
  return rooms.sort((a, b) => {
    if (a.sameProgress !== b.sameProgress) return a.sameProgress ? -1 : 1;
    return b.chat.id - a.chat.id;
  });
}
