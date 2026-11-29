/** @jest-environment node */

import type { OutboxRow, RawMessage } from "../storage/types";
import {
  applyMessageActions,
  buildDeleteText,
  buildEditText,
  canDeleteMessage,
  canEditMessage,
  createNewestFirstResolver,
  displayText,
  isActionMessageText,
  isEditChange,
  isEditMessageText,
  parseDeleteText,
  parseEditText,
  pendingActionsByTarget,
} from "./message-actions";

function message(patch: Partial<RawMessage> = {}): RawMessage {
  return {
    id: 1,
    chatId: 7,
    userid: "abcdit01",
    userNick: null,
    userFullname: null,
    userHash: null,
    serverTime: null,
    sentAt: 1,
    receivedAt: 1,
    important: false,
    text: "Hallo",
    photoId: null,
    fileId: null,
    position: null,
    ...patch,
  };
}

function row(patch: Partial<OutboxRow> = {}): OutboxRow {
  return {
    chatId: 7,
    text: "x",
    important: false,
    photoUri: null,
    fileUri: null,
    position: null,
    clientMessageId: "c1",
    status: "pending",
    attempts: 0,
    nextRetryAt: null,
    lastError: null,
    createdAt: 1,
    ...patch,
  };
}

describe("edit format", () => {
  it("builds and parses an edit", () => {
    const text = buildEditText(42, "  Neuer Text ");
    expect(text).toBe("[edit:42] Neuer Text");
    expect(parseEditText(text)).toEqual({ targetId: 42, text: "Neuer Text" });
  });

  it("keeps line breaks in the new text", () => {
    expect(parseEditText("[edit:3] a\nb")?.text).toBe("a\nb");
  });

  it("ignores normal text and broken edits", () => {
    expect(parseEditText("Hallo")).toBeNull();
    expect(parseEditText(null)).toBeNull();
    expect(parseEditText("[edit:abc] x")).toBeNull();
    expect(parseEditText("[edit:4]x")).toBeNull();
    expect(parseEditText("[edit:4]    ")).toBeNull();
    expect(parseEditText(" [edit:4] x")).toBeNull();
  });

  it("recognizes every text in edit format, also broken ones", () => {
    expect(isEditMessageText("[edit:4]    ")).toBe(true);
    expect(isEditMessageText("Hallo [edit:4] x")).toBe(false);
  });
});

describe("applyMessageActions: edits", () => {
  it("hides the edit and shows the new text on the original", () => {
    const result = applyMessageActions([
      message({ id: 1, text: "Hallo Wlet" }),
      message({ id: 2, text: "[edit:1] Hallo Welt" }),
    ]);
    expect(result.messages.map((m) => [m.id, m.text])).toEqual([[1, "Hallo Welt"]]);
    expect([...result.editedIds]).toEqual([1]);
  });

  it("uses the newest edit when there are several", () => {
    const result = applyMessageActions([
      message({ id: 1, text: "a" }),
      message({ id: 5, text: "[edit:1] c" }),
      message({ id: 3, text: "[edit:1] b" }),
    ]);
    expect(result.messages[0].text).toBe("c");
  });

  it("ignores edits from another author but still hides them", () => {
    const result = applyMessageActions([
      message({ id: 1, userid: "abcdit01", text: "Original" }),
      message({ id: 2, userid: "zzzzit99", text: "[edit:1] Gefälscht" }),
    ]);
    expect(result.messages.map((m) => m.text)).toEqual(["Original"]);
    expect(result.editedIds.size).toBe(0);
  });

  it("compares authors case-insensitively", () => {
    const result = applyMessageActions([
      message({ id: 1, userid: "ABCDIT01", text: "a" }),
      message({ id: 2, userid: "abcdit01", text: "[edit:1] b" }),
    ]);
    expect(result.messages[0].text).toBe("b");
  });

  it("ignores edits that are older than the original or point at unknown messages", () => {
    const result = applyMessageActions([
      message({ id: 1, text: "[edit:5] zu früh" }),
      message({ id: 5, text: "Original" }),
      message({ id: 6, text: "[edit:99] unbekannt" }),
    ]);
    expect(result.messages.map((m) => [m.id, m.text])).toEqual([[5, "Original"]]);
    expect(result.editedIds.size).toBe(0);
  });

  it("does not let an edit target another edit", () => {
    const result = applyMessageActions([
      message({ id: 1, text: "a" }),
      message({ id: 2, text: "[edit:1] b" }),
      message({ id: 3, text: "[edit:2] c" }),
    ]);
    expect(result.messages.map((m) => m.text)).toEqual(["b"]);
  });

  it("keeps the order of the remaining messages", () => {
    const result = applyMessageActions([
      message({ id: 3, text: "drei" }),
      message({ id: 2, text: "[edit:1] eins!" }),
      message({ id: 1, text: "eins" }),
    ]);
    expect(result.messages.map((m) => m.id)).toEqual([3, 1]);
  });
});

describe("pendingActionsByTarget", () => {
  it("returns the newest pending edit per original and ignores normal rows", () => {
    const result = pendingActionsByTarget([
      row({ clientMessageId: "a", text: "[edit:1] alt", createdAt: 1 }),
      row({ clientMessageId: "b", text: "[edit:1] neu", createdAt: 2, status: "failed" }),
      row({ clientMessageId: "c", text: "normal", createdAt: 3 }),
    ]);
    expect([...result.keys()]).toEqual([1]);
    const pending = result.get(1);
    expect(pending?.action === "edit" ? pending.editText : null).toBe("neu");
    expect(result.get(1)?.status).toBe("failed");
  });
});

describe("canEditMessage", () => {
  it("allows own text messages only", () => {
    expect(canEditMessage(message(), "ABCDIT01")).toBe(true);
    expect(canEditMessage(message({ userid: "other" }), "abcdit01")).toBe(false);
    expect(canEditMessage(message({ text: null, photoId: "p" }), "abcdit01")).toBe(false);
    expect(canEditMessage(message({ fileId: "f" }), "abcdit01")).toBe(false);
    expect(canEditMessage(message({ text: "[edit:1] x" }), "abcdit01")).toBe(false);
  });
});

describe("isEditChange and displayText", () => {
  it("requires a changed, non-empty text", () => {
    expect(isEditChange("Hallo", "Hallo ")).toBe(false);
    expect(isEditChange("Hallo", "  ")).toBe(false);
    expect(isEditChange("Hallo", "Hallo Welt")).toBe(true);
  });

  it("shows the new text of an edit in previews", () => {
    expect(displayText("[edit:1] Neu")).toBe("Neu");
    expect(displayText("Hallo")).toBe("Hallo");
    expect(displayText(null)).toBeNull();
  });
});

describe("delete format", () => {
  it("builds and parses a delete", () => {
    expect(buildDeleteText(42)).toBe("[delete:42]");
    expect(parseDeleteText("[delete:42]")).toEqual({ targetId: 42 });
    expect(parseDeleteText("[delete:42] ")).toEqual({ targetId: 42 });
  });

  it("ignores other text", () => {
    expect(parseDeleteText("[delete:x]")).toBeNull();
    expect(parseDeleteText("[delete:4] noch Text")).toBeNull();
    expect(parseDeleteText("Hallo [delete:4]")).toBeNull();
    expect(parseDeleteText(null)).toBeNull();
  });

  it("treats edits and deletes as action messages", () => {
    expect(isActionMessageText("[delete:4]")).toBe(true);
    expect(isActionMessageText("[edit:4] x")).toBe(true);
    expect(isActionMessageText("Hallo")).toBe(false);
  });
});

describe("applyMessageActions: deletes", () => {
  it("hides the delete and empties the original but keeps its place", () => {
    const result = applyMessageActions([
      message({ id: 2, text: "[delete:1]" }),
      message({ id: 1, text: "Geheim", sentAt: 99 }),
    ]);
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]).toMatchObject({ id: 1, text: null, sentAt: 99 });
    expect([...result.deletedIds]).toEqual([1]);
  });

  it("ignores deletes from another author", () => {
    const result = applyMessageActions([
      message({ id: 1, userid: "abcdit01", text: "Original" }),
      message({ id: 2, userid: "zzzzit99", text: "[delete:1]" }),
    ]);
    expect(result.messages.map((m) => m.text)).toEqual(["Original"]);
    expect(result.deletedIds.size).toBe(0);
  });

  it("lets a delete win over earlier and later edits", () => {
    const result = applyMessageActions([
      message({ id: 1, text: "a" }),
      message({ id: 2, text: "[edit:1] b" }),
      message({ id: 3, text: "[delete:1]" }),
      message({ id: 4, text: "[edit:1] c" }),
    ]);
    expect(result.messages.map((m) => [m.id, m.text])).toEqual([[1, null]]);
    expect(result.editedIds.size).toBe(0);
    expect([...result.deletedIds]).toEqual([1]);
  });

  it("does not let a delete target an action message", () => {
    const result = applyMessageActions([
      message({ id: 1, text: "a" }),
      message({ id: 2, text: "[edit:1] b" }),
      message({ id: 3, text: "[delete:2]" }),
    ]);
    expect(result.messages.map((m) => m.text)).toEqual(["b"]);
    expect(result.deletedIds.size).toBe(0);
  });

  it("removes photo and file ids of deleted messages", () => {
    const result = applyMessageActions([
      message({ id: 1, text: null, photoId: "p1" }),
      message({ id: 2, text: "[delete:1]" }),
    ]);
    expect(result.messages[0]).toMatchObject({ photoId: null, fileId: null });
  });
});

describe("pendingActionsByTarget with deletes", () => {
  it("lets a pending delete win over a pending edit", () => {
    const result = pendingActionsByTarget([
      row({ clientMessageId: "a", text: "[delete:1]", createdAt: 1 }),
      row({ clientMessageId: "b", text: "[edit:1] neu", createdAt: 2 }),
    ]);
    expect(result.get(1)?.action).toBe("delete");
  });
});

describe("createNewestFirstResolver", () => {
  it("resolves messages as the chat shows them, newest first", () => {
    const resolve = createNewestFirstResolver();
    const newestFirst = [
      message({ id: 5, text: "[delete:2]" }),
      message({ id: 4, text: "[edit:1] eins neu" }),
      message({ id: 3, userid: "zzzzit99", text: "[delete:1]" }),
      message({ id: 2, text: "zwei" }),
      message({ id: 1, text: "eins" }),
    ];
    expect(newestFirst.map((m) => resolve(m)?.text ?? null)).toEqual([
      null,
      null,
      null,
      null,
      "eins neu",
    ]);
  });
});

describe("canDeleteMessage and delete previews", () => {
  it("allows own messages only, also photos", () => {
    expect(canDeleteMessage(message(), "abcdit01")).toBe(true);
    expect(canDeleteMessage(message({ text: null, photoId: "p" }), "abcdit01")).toBe(true);
    expect(canDeleteMessage(message({ userid: "other" }), "abcdit01")).toBe(false);
    expect(canDeleteMessage(message({ text: "[delete:1]" }), "abcdit01")).toBe(false);
  });

  it("does not allow editing a delete message", () => {
    expect(canEditMessage(message({ text: "[delete:1]" }), "abcdit01")).toBe(false);
  });

  it("shows 'Nachricht gelöscht' in previews", () => {
    expect(displayText("[delete:1]")).toBe("Nachricht gelöscht");
  });
});
