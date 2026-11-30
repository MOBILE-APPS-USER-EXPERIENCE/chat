import { parseMessageMarkdown } from "./message-markdown";
import { isHorizontalSwipe, replyPreview, replyText, swipeOffset } from "./message-reply";
import type { RawMessage } from "../storage/types";

const storedMessage = (text: string | null): RawMessage => ({
  chatId: 1,
  id: 1,
  userid: "user2",
  userNick: "Alex",
  userFullname: null,
  userHash: null,
  serverTime: null,
  sentAt: 100,
  receivedAt: 200,
  important: false,
  text,
  photoId: null,
  fileId: null,
  position: null,
});

describe("message interaction", () => {
  it("accepts swipes in both horizontal directions and rejects vertical or short movement", () => {
    expect(isHorizontalSwipe(60, 4)).toBe(true);
    expect(isHorizontalSwipe(-60, 4)).toBe(true);
    expect(isHorizontalSwipe(20, 60)).toBe(false);
    expect(isHorizontalSwipe(5, 1)).toBe(false);
    expect(swipeOffset(-100)).toBe(-72);
    expect(swipeOffset(100)).toBe(72);
  });

  it("shows the decoded text in a reply preview", () => {
    expect(replyPreview(storedMessage("He said &#34;hi&#34;"), "user1"))
      .toEqual({ author: "Alex", text: 'He said "hi"' });
    expect(replyPreview(storedMessage("it&#39;s"), "user1"))
      .toEqual({ author: "Alex", text: "it's" });
  });

  it("sends an ordinary message unchanged and formats a reply as a Markdown quote", () => {
    expect(replyText("Danke!", null)).toBe("Danke!");
    const reply = replyText("Danke!", { author: "Alex", text: "**Vorlage**\nnächste Zeile" });
    expect(reply).toBe("> Alex · \\*\\*Vorlage\\*\\* nächste Zeile\n\nDanke!");
    expect(parseMessageMarkdown(reply).map(({ type }) => type)).toEqual(["blockquote", "space", "paragraph"]);
  });
});
