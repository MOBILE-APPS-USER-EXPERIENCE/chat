/** @jest-environment node */

import { forwardToChats, isPrivateChat, needsPrivacyConfirm } from "../forward-message";

describe("forwardToChats", () => {
  it("sends the forward text to every target and reports failed ones", async () => {
    const sent: [number, string][] = [];
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const result = await forwardToChats(
      { author: "Anna", text: "Hallo" },
      [{ id: 1, name: "Eins" }, { id: 2, name: "Zwei" }, { id: 3, name: "Drei" }],
      async (chatId, text) => {
        if (chatId === 2) throw new Error("offline");
        sent.push([chatId, text]);
      },
    );
    expect(sent).toEqual([[1, "[fwd:Anna] Hallo"], [3, "[fwd:Anna] Hallo"]]);
    expect(result.failed).toEqual([{ id: 2, name: "Zwei" }]);
    warn.mockRestore();
  });

  it("keeps the original author when forwarding a forward", async () => {
    const sent: string[] = [];
    await forwardToChats({ author: "Ben", text: "[fwd:Anna] Hallo" }, [{ id: 1, name: "x" }], async (_, text) => {
      sent.push(text);
    });
    expect(sent).toEqual(["[fwd:Anna] Hallo"]);
  });
});

describe("privacy", () => {
  it("treats private group chats and direct chats as private", () => {
    expect(isPrivateChat({ visibility: "private", directchat: false })).toBe(true);
    expect(isPrivateChat({ visibility: "public", directchat: true })).toBe(true);
    expect(isPrivateChat({ visibility: "public", directchat: false })).toBe(false);
  });

  it("asks only when a private message goes into a public chat", () => {
    const pub = { visibility: "public" as const, directchat: false };
    const priv = { visibility: "private" as const, directchat: false };
    expect(needsPrivacyConfirm({ sourceIsPrivate: true }, [priv, pub])).toBe(true);
    expect(needsPrivacyConfirm({ sourceIsPrivate: true }, [priv])).toBe(false);
    expect(needsPrivacyConfirm({ sourceIsPrivate: false }, [pub])).toBe(false);
  });
});
