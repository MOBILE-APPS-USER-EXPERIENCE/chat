import { downloadMessageAttachment, downloadMessagePhoto } from "@/messaging/runtime";
import { saveMessageFile } from "./message-file";
import { saveMessageAttachment } from "./save-message-attachment";

jest.mock("@/messaging/runtime", () => ({
  downloadMessageAttachment: jest.fn(),
  downloadMessagePhoto: jest.fn(),
}));
jest.mock("./message-file", () => ({ saveMessageFile: jest.fn() }));

it("saves the photo cache bytes without downloading a file", async () => {
  jest.mocked(downloadMessagePhoto).mockResolvedValue({
    photoId: "p", base64: "YQ==", contentType: "image/png", updatedAt: 1,
  });
  jest.mocked(saveMessageFile).mockResolvedValue(true);
  const current = () => true;
  await expect(saveMessageAttachment("account", { kind: "photo", name: "photo.png", serverId: "p" }, current))
    .resolves.toBe(true);
  expect(downloadMessagePhoto).toHaveBeenCalledWith("account", "p");
  expect(downloadMessageAttachment).not.toHaveBeenCalled();
  expect(saveMessageFile).toHaveBeenCalledWith("YQ==", "photo.png", "image/png", current);
});
