import { buildEventText, type NewEnvelopeEvent } from "../../envelope";
import { SharedImages } from "../sharedImages";
import { createMemoryAccountStorage } from "../../storage/memory";
import { msg } from "./fakes";

const row = (id: number, userHash: string, event: NewEnvelopeEvent, photoId: string | null = null) => ({
  ...msg(id, buildEventText(`event-000${id}`, event)), userHash, photoId,
});
const image = "publisher:event-0001";
const storage = () => {
  const db = createMemoryAccountStorage();
  return { getRepository: () => db.mainChatMedia, isCurrent: () => true, now: () => 1 };
};

it("shares the catalog and keeps each author's profile choice independent", async () => {
  const rows = [
    row(1, "publisher", { type: "gallery.add", payload: { name: "Library photo" } }, "png-1"),
    row(2, "alice", { type: "profile.image", payload: { image } }),
    row(3, "bob", { type: "profile.image", payload: { image: "unknown:event-0009" } }),
    row(4, "bob", { type: "gallery.remove", payload: { image } }),
  ];
  const read = jest.fn().mockImplementation(async (cursor: number) => rows.filter(({ id }) => id > cursor));
  const download = jest.fn().mockResolvedValue("data:image/png;base64,test");
  const pictures = new SharedImages({ read, publish: jest.fn(), download }, "alice", () => "event-next", jest.fn(), storage());

  await pictures.refresh();
  expect(pictures.catalog()).toEqual([{ id: image, name: "Library photo", photoId: "png-1", publisher: "publisher" }]);
  expect(pictures.avatar("alice")).toBe(image);
  expect(pictures.avatar("bob")).toBeUndefined();
  await Promise.all([pictures.load(image), pictures.load(image)]);
  expect(download.mock.calls).toEqual([["png-1"]]);

  rows.push(row(5, "publisher", { type: "gallery.remove", payload: { image } }));
  await pictures.refresh();
  expect(read.mock.calls).toEqual([[0], [4]]);
  expect(pictures.catalog()).toEqual([]);
  expect(pictures.avatar("alice")).toBeUndefined();
  expect(pictures.source(image)).toBeUndefined();
});

it("sends a choice without attaching the image a second time and immediately updates the local avatar", async () => {
  const read = jest.fn().mockResolvedValueOnce([
    row(1, "publisher", { type: "gallery.add", payload: { name: "Library photo" } }, "png-1"),
  ]).mockResolvedValue([]);
  const publish = jest.fn().mockResolvedValue(undefined);
  const pictures = new SharedImages({ read, publish, download: jest.fn() }, "alice", () => "event-next", jest.fn(), storage());
  await pictures.refresh();

  await expect(pictures.remove(image)).rejects.toThrow("selbst veröffentlichte");
  await pictures.selectAvatar(image);
  expect(publish.mock.calls).toEqual([
    [buildEventText("event-next", { type: "profile.image", payload: { image } }), undefined],
  ]);
  expect(pictures.avatar("alice")).toBe(image);
});

it("restores the saved gallery and selection without a network request", async () => {
  const account = storage();
  const read = jest.fn().mockResolvedValue([
    row(1, "publisher", { type: "gallery.add", payload: { name: "Photo" } }, "png-1"),
    row(2, "alice", { type: "profile.image", payload: { image } }),
  ]);
  const api = { read, publish: jest.fn(), download: jest.fn() };
  await new SharedImages(api, "alice", () => "id", jest.fn(), account).refresh();
  read.mockRejectedValue(new Error("offline"));
  const restored = new SharedImages(api, "alice", () => "id", jest.fn(), account);
  await restored.restore();
  expect(restored.catalog()).toMatchObject([{ id: image, photoId: "png-1" }]);
  expect(restored.avatar("alice")).toBe(image);
  expect(read).toHaveBeenCalledTimes(1);
  read.mockResolvedValue([]);
  await restored.refresh();
  expect(read).toHaveBeenLastCalledWith(2);
});
