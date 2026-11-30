import { decodeLegacyText } from "../envelope";

/**
 * Text of a stored message as it should be shown or compared. Rows in the database keep the raw
 * server text; only the display path decodes the HS quote entities.
 */
export function displayMessageText(message: { text: string | null }): string {
  return decodeLegacyText(message.text ?? "");
}
