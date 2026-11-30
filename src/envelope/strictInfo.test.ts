/** @jest-environment node */

import { buildChatName } from "./header";
import { strictInfoOf } from "./strictInfo";
import type { StrictChatLike } from "./strictInfo";

const groupName = buildChatName("Lerngruppe", { kind: "group", moderation: true });

function chat(patch: Partial<StrictChatLike> = {}): StrictChatLike {
  return {
    id: 7,
    name: "Lerngruppe",
    directchat: false,
    ownerUserid: "owner01",
    strictUpgrade: null,
    ...patch,
  };
}

describe("strictInfoOf", () => {
  test("a valid name header wins over an upgrade", () => {
    expect(
      strictInfoOf(
        chat({
          name: groupName,
          strictUpgrade: { fromId: 12, kind: "group", moderation: false },
        }),
      ),
    ).toEqual({
      display: "Lerngruppe",
      header: { kind: "group", moderation: true },
      startServerId: null,
    });
  });

  test("chat 0 is never strict, even with an upgrade", () => {
    expect(
      strictInfoOf(chat({ id: 0, strictUpgrade: { fromId: 12, kind: "group", moderation: false } })),
    ).toBeNull();
  });

  test("a chat without an owner can never be upgraded", () => {
    expect(
      strictInfoOf(
        chat({ ownerUserid: null, strictUpgrade: { fromId: 12, kind: "group", moderation: false } }),
      ),
    ).toBeNull();
  });

  test("an upgrade whose kind mismatches directchat is not strict", () => {
    expect(
      strictInfoOf(chat({ strictUpgrade: { fromId: 12, kind: "direct", moderation: false } })),
    ).toBeNull();
    expect(
      strictInfoOf(
        chat({ directchat: true, strictUpgrade: { fromId: 12, kind: "group", moderation: false } }),
      ),
    ).toBeNull();
  });

  test("a matching upgrade starts at its row and keeps the raw name", () => {
    expect(
      strictInfoOf(chat({ strictUpgrade: { fromId: 12, kind: "group", moderation: true } })),
    ).toEqual({
      display: "Lerngruppe",
      header: { kind: "group", moderation: true },
      startServerId: 12,
    });
  });

  test("a direct upgrade requires the directchat flag", () => {
    expect(
      strictInfoOf(
        chat({ directchat: true, strictUpgrade: { fromId: 4, kind: "direct", moderation: false } }),
      ),
    ).toEqual({
      display: "Lerngruppe",
      header: { kind: "direct", moderation: false },
      startServerId: 4,
    });
  });

  test("a chat without a header and without an upgrade is foreign", () => {
    expect(strictInfoOf(chat())).toBeNull();
    expect(strictInfoOf(chat({ strictUpgrade: undefined }))).toBeNull();
  });
});
