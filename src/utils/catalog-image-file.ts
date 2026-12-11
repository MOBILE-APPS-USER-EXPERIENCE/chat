import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

export async function prepareCatalogImage(uri: string, maxDimension: number): Promise<string> {
  const context = ImageManipulator.manipulate(uri);
  try {
    const original = await context.renderAsync();
    const { width, height } = original;
    original.release();
    if (width < 1 || height < 1) throw new Error("Ungültige Bildgröße.");
    if (Math.max(width, height) > maxDimension) {
      context.resize(width >= height ? { width: maxDimension } : { height: maxDimension });
    }
    const output = await context.renderAsync();
    try {
      const { base64 } = await output.saveAsync({ format: SaveFormat.PNG, base64: true });
      if (!base64) throw new Error("Das Bild konnte nicht als PNG gespeichert werden.");
      return base64;
    } finally {
      output.release();
    }
  } finally {
    context.release();
  }
}
