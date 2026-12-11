export async function prepareCatalogImage(uri: string, maxDimension: number): Promise<string> {
  const image = new Image();
  image.src = uri;
  await image.decode();
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  if (width < 1 || height < 1) throw new Error("Ungültige Bildgröße.");
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Bildbearbeitung nicht verfügbar.");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png").slice("data:image/png;base64,".length);
}
