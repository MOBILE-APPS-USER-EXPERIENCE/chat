export const MAX_AVATAR_FILE_SIZE = 5 * 1024 * 1024;
export const PROFILE_AVATAR_DIMENSION = 512;

export type SquareCrop = Readonly<{
  originX: number;
  originY: number;
  width: number;
  height: number;
}>;

export function assertAvatarFileSize(size: number): void {
  if (!Number.isFinite(size) || size < 0) {
    throw new Error("Die Bildgröße konnte nicht überprüft werden.");
  }
  if (size > MAX_AVATAR_FILE_SIZE) {
    throw new Error("Das Bild darf höchstens 5 MB groß sein.");
  }
}

export function squareAvatarCrop(width: number, height: number): SquareCrop {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error("Die Bildmaße konnten nicht gelesen werden.");
  }
  const side = Math.floor(Math.min(width, height));
  return {
    originX: Math.floor((width - side) / 2),
    originY: Math.floor((height - side) / 2),
    width: side,
    height: side,
  };
}
