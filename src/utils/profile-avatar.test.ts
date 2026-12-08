import { assertAvatarFileSize, MAX_AVATAR_FILE_SIZE, squareAvatarCrop } from "./profile-avatar";

describe("profile avatar image preparation", () => {
  it("crops a landscape image to a centered square", () => {
    expect(squareAvatarCrop(1200, 800)).toEqual({
      originX: 200,
      originY: 0,
      width: 800,
      height: 800,
    });
  });

  it("accepts images up to 5 MB and rejects larger files", () => {
    expect(() => assertAvatarFileSize(MAX_AVATAR_FILE_SIZE)).not.toThrow();
    expect(() => assertAvatarFileSize(MAX_AVATAR_FILE_SIZE + 1)).toThrow("5 MB");
  });
});
