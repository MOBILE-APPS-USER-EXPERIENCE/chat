/** @jest-environment node */

import { encodeEvent } from "./codec";
import { findUpgrade } from "./findUpgrade";
import { buildChatName } from "./header";
import { projectChat } from "./projector";
import { strictInfoOf } from "./strictInfo";
import type { EnvelopeEvent, ProjectionRow } from "./types";

const owner = "owner01";
const member = "member01";

function wire(id: number, type: string, payload: Record<string, unknown> = {}): string {
  const event: EnvelopeEvent = { id: `event-${String(id).padStart(8, "0")}`, type, payload };
  return encodeEvent(event);
}

function row(serverId: number, author: string, text: string | null): ProjectionRow {
  return { serverId, author, text };
}

const chat = { id: 17, ownerUserid: owner, directchat: false };

describe("findUpgrade", () => {
  test("returns the valid owner upgrade with the lowest server id, independent of row order", () => {
    const rows = [
      row(9, owner, wire(9, "chat.upgrade", { kind: "group", moderation: true })),
      row(3, owner, wire(3, "chat.upgrade", { kind: "group", moderation: false })),
      row(5, member, wire(5, "message", { text: "hi" })),
    ];
    expect(findUpgrade(rows, chat)).toEqual({
      serverId: 3,
      header: { kind: "group", moderation: false },
    });
    expect(findUpgrade([...rows].reverse(), chat)).toEqual({
      serverId: 3,
      header: { kind: "group", moderation: false },
    });
  });

  test("ignores a non-owner upgrade and a wrong-kind upgrade", () => {
    expect(findUpgrade([row(1, member, wire(1, "chat.upgrade", { kind: "group" }))], chat)).toBeNull();
    expect(findUpgrade([row(1, owner, wire(1, "chat.upgrade", { kind: "direct" }))], chat)).toBeNull();
    expect(
      findUpgrade([row(1, owner, wire(1, "chat.upgrade", { kind: "direct" }))], {
        ...chat,
        directchat: true,
      }),
    ).toEqual({ serverId: 1, header: { kind: "direct", moderation: false } });
  });

  test("ignores undecodable rows, other event types and plain text", () => {
    const rows = [
      row(1, owner, "plain text"),
      row(2, owner, "cc1.not-base64!"),
      row(3, owner, wire(3, "message", { text: "hi" })),
      row(4, owner, null),
    ];
    expect(findUpgrade(rows, chat)).toBeNull();
  });

  test("chat 0 and a chat without an owner can never be upgraded", () => {
    const rows = [row(1, owner, wire(1, "chat.upgrade", { kind: "group" }))];
    expect(findUpgrade(rows, { ...chat, id: 0 })).toBeNull();
    expect(findUpgrade(rows, { ...chat, ownerUserid: null })).toBeNull();
  });

  test("matches the owner case-insensitively", () => {
    expect(
      findUpgrade([row(1, "OWNER01", wire(1, "chat.upgrade", { kind: "group" }))], chat),
    ).toEqual({ serverId: 1, header: { kind: "group", moderation: false } });
  });
});

describe("findUpgrade and the projector agree", () => {
  const cases: { name: string; rows: ProjectionRow[]; chat: typeof chat }[] = [
    {
      name: "owner upgrade",
      rows: [
        row(1, member, "before"),
        row(3, owner, wire(3, "chat.upgrade", { kind: "group", moderation: true })),
        row(4, member, wire(4, "message", { text: "after" })),
      ],
      chat,
    },
    {
      name: "non-owner upgrade",
      rows: [row(1, member, wire(1, "chat.upgrade", { kind: "group" }))],
      chat,
    },
    {
      name: "wrong kind",
      rows: [row(1, owner, wire(1, "chat.upgrade", { kind: "direct" }))],
      chat,
    },
    {
      name: "two upgrades, the lowest wins",
      rows: [
        row(2, owner, wire(2, "chat.upgrade", { kind: "group", moderation: false })),
        row(6, owner, wire(6, "chat.upgrade", { kind: "group", moderation: true })),
      ],
      chat,
    },
  ];

  test.each(cases)("$name", ({ rows, chat: chatInput }) => {
    const found = findUpgrade(rows, chatInput);
    const projection = projectChat({
      chat: { ...chatInput, name: "Study group", visibility: "private" },
      rows,
      participants: [owner, member],
      selfUserid: owner,
    });
    expect(projection.mode).toBe(found === null ? "foreign" : "strict");
    expect(projection.startServerId).toBe(found?.serverId ?? null);
    expect(projection.header).toEqual(found?.header ?? null);
  });

  test("a name header wins over an upgrade in both", () => {
    const rows = [row(3, owner, wire(3, "chat.upgrade", { kind: "group", moderation: true }))];
    const name = buildChatName("Study group", { kind: "group", moderation: false });
    const projection = projectChat({
      chat: { ...chat, name, visibility: "private" },
      rows,
      participants: [owner],
      selfUserid: owner,
    });
    expect(projection.startServerId).toBe(3);
    expect(projection.header).toEqual({ kind: "group", moderation: false });
    // strictInfoOf with the stored upgrade agrees with the projector's header.
    expect(
      strictInfoOf({ ...chat, name, strictUpgrade: { fromId: 3, kind: "group", moderation: true } }),
    ).toEqual({ display: "Study group", header: { kind: "group", moderation: false }, startServerId: null });
  });
});
