import { launchImageLibraryAsync } from "expo-image-picker";

import { base64Size, MAX_PHOTO_BYTES, photoName, PNG_PREFIX, type SelectedAttachment } from "@/messaging/messageAttachments";
import { prepareCatalogImage } from "./catalog-image-file";

export async function pickMessagePhoto(): Promise<SelectedAttachment | undefined> {
  const result = await launchImageLibraryAsync({ mediaTypes: ["images"] });
  const asset = result.assets?.[0];
  if (!asset) return undefined;

  try {
    let photo = await prepareCatalogImage(asset.uri, 1024);
    if (base64Size(photo) > MAX_PHOTO_BYTES) photo = await prepareCatalogImage(asset.uri, 448);
    if (base64Size(photo) > MAX_PHOTO_BYTES) throw new Error("Das Bild konnte nicht ausreichend verkleinert werden.");
    return { name: photoName(asset.fileName ?? "Bild"), uri: PNG_PREFIX + photo };
  } finally {
    if (asset.uri.startsWith("blob:")) URL.revokeObjectURL(asset.uri);
  }
}
