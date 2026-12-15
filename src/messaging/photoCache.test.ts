import { createMemoryAccountStorage } from "../storage/memory";
import { blobBase64 } from "../utils/blob-base64";
import { AccessDeniedError } from "./errors";
import { PhotoCache, photoForSaving } from "./photoCache";

jest.mock("../utils/blob-base64", () => ({ blobBase64: jest.fn() }));

it("reads memory before storage and storage before network, touching memory hits", async () => {
  const { attachments } = createMemoryAccountStorage();
  await attachments.upsert({ photoId: "disk", base64: "ZGlzaw==", contentType: "image/png", updatedAt: 1 });
  let now = 1;
  const fetchPhoto = jest.fn(async () => ({
    blob: new Blob(), contentType: "image/png", contentDisposition: null,
  }));
  jest.mocked(blobBase64).mockResolvedValue("bmV0");
  const get = jest.spyOn(attachments, "get");
  const cache = new PhotoCache({ getRepository: () => attachments, fetchPhoto, isCurrent: () => true, now: () => now });
  expect((await cache.get("disk")).base64).toBe("ZGlzaw==");
  expect(fetchPhoto).not.toHaveBeenCalled();
  now = 60_001;
  expect((await cache.get("disk")).base64).toBe("ZGlzaw==");
  expect(get).toHaveBeenCalledTimes(1);
  expect((await attachments.get("disk", now))?.updatedAt).toBe(now);
  expect((await cache.get("new")).base64).toBe("bmV0");
  expect(fetchPhoto).toHaveBeenCalledTimes(1);
  expect((await attachments.get("new", now))?.base64).toBe("bmV0");
});

it("saves a cached image offline and reports an offline miss", async () => {
  const { attachments } = createMemoryAccountStorage();
  await attachments.upsert({ photoId: "p", base64: "YQ==", contentType: "image/png", updatedAt: 1 });
  const offline = new Error("offline");
  const fetchPhoto = jest.fn().mockRejectedValue(offline);
  const cache = new PhotoCache({ getRepository: () => attachments, fetchPhoto, isCurrent: () => true, now: () => 1 });
  await expect(photoForSaving(cache, "p", (error) => error === offline)).resolves.toMatchObject({ base64: "YQ==" });
  expect(fetchPhoto).not.toHaveBeenCalled();
  await expect(photoForSaving(cache, "missing", (error) => error === offline))
    .rejects.toThrow("Bild ist offline nicht verfügbar.");
  fetchPhoto.mockRejectedValue(new AccessDeniedError());
  await expect(photoForSaving(cache, "blocked", () => false))
    .rejects.toThrow("Bild ist offline nicht verfügbar.");
});

it("does not cache a response after the active account changes", async () => {
  const { attachments } = createMemoryAccountStorage();
  let current = true;
  let release: ((value: { blob: Blob; contentType: string; contentDisposition: null }) => void) | undefined;
  const cache = new PhotoCache({
    getRepository: () => attachments,
    fetchPhoto: () => new Promise((resolve) => { release = resolve; }),
    isCurrent: () => current,
    now: () => 1,
  });
  const pending = cache.get("p");
  await Promise.resolve();
  current = false;
  if (!release) throw new Error("expected a pending photo request");
  release({ blob: new Blob(), contentType: "image/png", contentDisposition: null });
  await expect(pending).rejects.toThrow("Die aktive Anmeldung hat sich geändert.");
  expect(await attachments.get("p", 1)).toBeNull();
});
