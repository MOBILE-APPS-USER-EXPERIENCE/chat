import type { ChatRow } from "../storage/types";
import { chatKind, chatTitle } from "./chat-header";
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
 * Public study rooms (header kind `study-room`, ADR-011) for one module, rooms with the same
 * progress first, then newest first. Joined rooms are kept (shown with "Öffnen"); chats that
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
      chatKind(chat) !== "study-room" ||
      chat.visibility !== "public" ||
      chat.missingSince !== null ||
      chat.goneAt !== null
    ) {
      continue;
    }
    const info = parseStudyRoomName(chatTitle(chat));
    if (info?.module !== module) continue;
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
