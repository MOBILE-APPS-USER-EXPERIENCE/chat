export function blobBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Die Datei konnte nicht gelesen werden."));
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === "string" && result.includes(";base64,")) {
        resolve(result.slice(result.indexOf(";base64,") + ";base64,".length));
      } else {
        reject(new Error("Die Datei konnte nicht gelesen werden."));
      }
    };
    reader.readAsDataURL(blob);
  });
}
