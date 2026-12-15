import { decodeBase64Url, encodeBase64Url } from "@/envelope/base64url";
import { encodeUtf8, decodeUtf8 } from "@/envelope/utf8";
import { parseServerUrl } from "@/session/serverUrl";
import { getRandomBytesAsync, digestStringAsync, CryptoDigestAlgorithm, CryptoEncoding } from "expo-crypto";

export interface QrInvitePayload {
  l: number;
  c: number;
  n: string;
  u: string;
  t: string;
}

export const QR_INVITE_TTL_MS = 5 * 60_000;
export const QR_INVITE_GRACE_MS = 30_000;
export const QR_INVITE_POLL_MS = 3_000;
export const QR_INVITE_SCANNER_WAIT_MS = 45_000;
export const QR_INVITE_MAX_INVITES = 30;
export const QR_INVITE_NAME_LIMIT = 40;
export const QR_INVITE_MAX_TEXT_LENGTH = 600;
const noncePattern = /^[A-Za-z0-9_-]{22}$/;

export function clipQrChatName(name: string): string {
  const clipped = name.trim().normalize("NFC").slice(0, QR_INVITE_NAME_LIMIT);
  return clipped.trim();
}

export function buildQrInviteText(payload: QrInvitePayload): string {
  if (!Number.isSafeInteger(payload.l) || payload.l <= 0 ||
      !Number.isSafeInteger(payload.c) || payload.c <= 0 ||
      !noncePattern.test(payload.n) ||
      typeof payload.t !== "string" || payload.t.length === 0 ||
      payload.t.length > QR_INVITE_NAME_LIMIT) {
    throw new RangeError("Ungültige QR-Einladungsdaten.");
  }
  const parsed = parseServerUrl(payload.u);
  if (!parsed.ok || parsed.url !== payload.u) throw new RangeError("Ungültige Server-Adresse.");
  const text = `ccqr1.${encodeBase64Url(encodeUtf8(JSON.stringify({ l: payload.l, c: payload.c, n: payload.n, u: payload.u, t: payload.t })))}`;
  if (text.length > QR_INVITE_MAX_TEXT_LENGTH) throw new RangeError("QR-Einladung ist zu lang.");
  return text;
}

export function parseQrInviteText(text: string): QrInvitePayload | null {
  if (typeof text !== "string" || text.length > QR_INVITE_MAX_TEXT_LENGTH || !text.startsWith("ccqr1.")) return null;
  const body = text.slice("ccqr1.".length);
  const bytes = decodeBase64Url(body);
  if (bytes === null) return null;
  const json = decodeUtf8(bytes);
  if (json === null) return null;
  try {
    const value = JSON.parse(json) as unknown;
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    const candidate = value as Record<string, unknown>;
    if (!Number.isSafeInteger(candidate.l) || (candidate.l as number) <= 0 ||
        !Number.isSafeInteger(candidate.c) || (candidate.c as number) <= 0 ||
        typeof candidate.n !== "string" || !noncePattern.test(candidate.n) ||
        typeof candidate.u !== "string" ||
        typeof candidate.t !== "string" || candidate.t.length === 0 || candidate.t.length > QR_INVITE_NAME_LIMIT) {
      return null;
    }
    const parsed = parseServerUrl(candidate.u);
    if (!parsed.ok || parsed.url !== candidate.u) return null;
    return { l: candidate.l as number, c: candidate.c as number, n: candidate.n, u: candidate.u, t: candidate.t };
  } catch {
    return null;
  }
}

export async function createQrNonce(): Promise<string> {
  const bytes = await getRandomBytesAsync(16);
  return encodeBase64Url(new Uint8Array(bytes));
}

export async function sha256Hex(text: string): Promise<string> {
  return digestStringAsync(CryptoDigestAlgorithm.SHA256, text, { encoding: CryptoEncoding.HEX });
}

export type QrSessionPhase = "active" | "grace" | "expired";

export function qrSessionPhase(
  now: number,
  startedAt: number,
  graceDeadline: number | null,
): QrSessionPhase {
  if (graceDeadline !== null) return now < graceDeadline ? "grace" : "expired";
  return now - startedAt < QR_INVITE_TTL_MS ? "active" : "grace";
}
