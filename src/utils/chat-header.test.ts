/** @jest-environment node */
import { buildChatName } from "../envelope";
import { chatHeader, chatKind, chatTitle } from "./chat-header";

const name = buildChatName({ kind: "study-room", moderation: true, name: "Mathe 2 · Blatt 1" });

describe("chat header helpers", () => {
    it("reads title, kind and header", () => {
        const chat = { id: 3, name, directchat: false };
        expect(chatTitle(chat)).toBe("Mathe 2 · Blatt 1");
        expect(chatKind(chat)).toBe("study-room");
        expect(chatHeader(chat)?.moderation).toBe(true);
    });

    it("falls back to the raw name without a header", () => {
        const chat = { id: 3, name: "Fremd", directchat: false };
        expect(chatTitle(chat)).toBe("Fremd");
        expect(chatKind(chat)).toBeNull();
    });

    it("ignores purpose fields on non-system headers", () => {
        const chat = {
            id: 3,
            name: buildChatName({
                kind: "group",
                moderation: false,
                name: "Ordinary",
                purpose: "admin",
            }),
            directchat: false,
        };
        expect(chatHeader(chat)?.purpose).toBeUndefined();
    });
});
