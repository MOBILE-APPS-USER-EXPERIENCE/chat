import { buildChatName, buildEventText } from "../../envelope";
import { canSetGroupImage, latestGroupImage } from "../groupChatImage";
import type { ChatRow } from "../../storage/types";
import { msg, snap } from "./fakes";

it("uses the latest owner attachment and ignores ordinary, forged, and duplicate rows", () => {
  const image = (id: string) => buildEventText(id, { type: "chat.image", payload: {} });
  const row = (id: number, userid: string, text: string, photoId: string | null) => ({
    ...msg(id, text), userid, photoId, chatId: 7, receivedAt: 0,
  });
  expect(latestGroupImage([
    row(1, "owner", image("owner-0001"), "first"),
    row(2, "owner", image("owner-0002"), "latest"),
    row(3, "member", image("owner-0003"), "forged"),
    row(4, "owner", "ordinary photo", "ordinary"),
    row(5, "owner", image("owner-0001"), "retry"),
    row(6, "owner", image("owner-0004"), null),
  ], "owner")).toBe("latest");
});

it("allows only the active owner of a group chat to publish", () => {
  const chat: ChatRow = {
    ...snap(7, { ownerUserid: "owner", role: "owner", joined: true }),
    firstSeenAt: 0, missingSince: null, goneAt: null, syncedAt: 0, polledUpTo: 0, lastPolledAt: null,
  };
  expect(canSetGroupImage(chat, "OWNER")).toBe(true);
  expect(canSetGroupImage(chat, "member")).toBe(false);
  expect(canSetGroupImage({ ...chat, joined: false }, "owner")).toBe(false);
  expect(canSetGroupImage({ ...chat, directchat: true,
    name: buildChatName({ kind: "direct", moderation: false, name: "Direct chat" }) }, "owner")).toBe(false);
});
