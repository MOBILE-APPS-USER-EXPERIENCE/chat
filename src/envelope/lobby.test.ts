import { buildLobbyJoinPayload, computeLobbyProof, isLobbyJoinPayload } from "./lobby";

describe("lobby.join envelope payload", () => {
  test("accepts a positive chat id and a 64-character lowercase proof", () => {
    const payload = buildLobbyJoinPayload(42, "a".repeat(64));
    expect(isLobbyJoinPayload(payload)).toBe(true);
  });

  test("rejects invalid chat ids and proofs", () => {
    expect(isLobbyJoinPayload({ chat: 0, proof: "a".repeat(64) })).toBe(false);
    expect(isLobbyJoinPayload({ chat: 42, proof: "A".repeat(64) })).toBe(false);
    expect(isLobbyJoinPayload({ chat: 42, proof: "short" })).toBe(false);
  });

  test("computes proof from injected digest", async () => {
    const digest = jest.fn(async (text: string) => `digest:${text}`);
    await expect(computeLobbyProof(7, 42, "nonce", "userhash", digest))
      .resolves.toBe("digest:ccqr1:7:42:nonce:userhash");
  });
});
