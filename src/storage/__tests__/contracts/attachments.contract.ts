import { IMAGE_CACHE_BUDGET } from "../../attachmentCache";
import type { AccountStorage } from "../../ports";

export function attachmentRepositoryContract(name: string, make: () => Promise<AccountStorage>) {
  describe(`AttachmentRepository (${name})`, () => {
    it("throttles access timestamps using injected time", async () => {
      const { attachments } = await make();
      await attachments.upsert({ photoId: "p", base64: "YWJj", contentType: "image/png", updatedAt: 1_000 });
      expect((await attachments.get("p", 60_999))?.updatedAt).toBe(1_000);
      expect((await attachments.get("p", 61_000))?.updatedAt).toBe(61_000);
      await attachments.touch("p", 121_000);
      expect((await attachments.get("p", 121_001))?.updatedAt).toBe(121_000);
      await attachments.touch("missing", 121_000);
    });

    it("evicts least recently used images using the decoded-byte budget", async () => {
      const { attachments } = await make();
      const bytesPerImage = Math.floor(IMAGE_CACHE_BUDGET / 3) + 3;
      const encoded = "A".repeat(Math.ceil(bytesPerImage / 3) * 4);
      for (const [photoId, updatedAt] of [["a", 1], ["b", 2]] as const) {
        await attachments.upsert({ photoId, base64: encoded, contentType: "image/png", updatedAt });
      }
      await attachments.touch("a", 60_002);
      await attachments.upsert({ photoId: "c", base64: encoded, contentType: "image/png", updatedAt: 60_003 });
      expect(await attachments.get("b", 60_003)).toBeNull();
      expect(await attachments.get("a", 60_003)).not.toBeNull();
      expect(await attachments.get("c", 60_003)).not.toBeNull();
    });

    it("keeps an image at the exact budget and evicts it when one more byte is added", async () => {
      const { attachments } = await make();
      const exactBudget = "A".repeat(IMAGE_CACHE_BUDGET / 3 * 4);
      await attachments.upsert({ photoId: "full", base64: exactBudget, contentType: null, updatedAt: 1 });
      expect(await attachments.get("full", 1)).not.toBeNull();
      await attachments.upsert({ photoId: "one", base64: "YQ==", contentType: null, updatedAt: 2 });
      expect(await attachments.get("full", 2)).toBeNull();
      expect(await attachments.get("one", 2)).not.toBeNull();
    });

  });
}
