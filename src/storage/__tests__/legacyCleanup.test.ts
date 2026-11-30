/** @jest-environment node */
import { removeLegacyKeys, type LegacyCleanupBackend } from "../legacyCleanup";

class FakeBackend implements LegacyCleanupBackend {
  readonly keys = new Set<string>();
  readonly removed: string[][] = [];

  async getAllKeys(): Promise<readonly string[]> {
    return [...this.keys];
  }

  async multiRemove(keys: readonly string[]): Promise<void> {
    this.removed.push([...keys]);
    for (const key of keys) this.keys.delete(key);
  }
}

function backendWith(...keys: string[]): FakeBackend {
  const backend = new FakeBackend();
  for (const key of keys) backend.keys.add(key);
  return backend;
}

describe("removeLegacyKeys", () => {
  it("removes the old session keys and the old per-account blobs", async () => {
    const backend = backendWith(
      "chat.token",
      "chat.adminKey",
      "chat.baseUrl",
      "chat.messageTags.v1.acc-1",
      "chat.messageReactions.v1.acc-1",
      "learningStatus.acc-1",
    );

    await removeLegacyKeys(backend);

    expect(backend.keys.size).toBe(0);
    expect(backend.removed).toHaveLength(1);
    expect([...backend.removed[0]].sort()).toEqual([
      "chat.adminKey",
      "chat.baseUrl",
      "chat.messageReactions.v1.acc-1",
      "chat.messageTags.v1.acc-1",
      "chat.token",
      "learningStatus.acc-1",
    ]);
  });

  it("leaves every other key alone", async () => {
    const backend = backendWith(
      "registry.v1",
      "session.selectedServerId",
      "storage.pendingDeletions",
      "chat.secret.token.x",
      "chat.token",
      "learningStatus.acc-1",
    );

    await removeLegacyKeys(backend);

    expect([...backend.keys].sort()).toEqual([
      "chat.secret.token.x",
      "registry.v1",
      "session.selectedServerId",
      "storage.pendingDeletions",
    ]);
  });

  it("is a no-op when nothing matches", async () => {
    const backend = backendWith("registry.v1", "session.selectedServerId");

    await removeLegacyKeys(backend);

    expect(backend.removed).toEqual([]);
    expect([...backend.keys].sort()).toEqual([
      "registry.v1",
      "session.selectedServerId",
    ]);
  });

  it("is idempotent", async () => {
    const backend = backendWith("chat.token", "learningStatus.acc-1");

    await removeLegacyKeys(backend);
    await removeLegacyKeys(backend);

    expect(backend.removed).toHaveLength(1);
    expect(backend.keys.size).toBe(0);
  });
});
