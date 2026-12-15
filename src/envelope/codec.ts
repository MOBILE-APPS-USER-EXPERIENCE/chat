import { safeAttachmentName } from "./attachment-names";
import { decodeBase64Url, encodeBase64Url } from "./base64url";
import type {
  DecodeResult,
  DecodedEnvelopeEvent,
  EnvelopeEvent,
  KnownEnvelopeEvent,
  KnownEventType,
  ValidationResult,
} from "./types";
import { decodeUtf8, encodeUtf8 } from "./utf8";
import { isLobbyJoinPayload } from "./lobby";

const maximumTextLength = 48_000;
const maximumPayloadDepth = 8;
const idPattern = /^[A-Za-z0-9-]{8,64}$/;
const typePattern = /^[a-z][a-z0-9.]{0,31}$/;
const useridPattern = /^[a-z]{4}it[0-9]{2}$/;
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasForbiddenKey(value: unknown, depth = 0): boolean {
  if (depth > maximumPayloadDepth) return true;
  if (Array.isArray(value)) return value.some((entry) => hasForbiddenKey(entry, depth + 1));
  if (!isRecord(value)) return false;
  return Object.keys(value).some((key) => key === "__proto__" || hasForbiddenKey(value[key], depth + 1));
}

function validId(value: unknown): value is string {
  return typeof value === "string" && idPattern.test(value);
}

function validReference(value: unknown): value is string {
  return validId(value);
}

export function isValidUserid(value: unknown): value is string {
  return typeof value === "string" && useridPattern.test(value);
}

function validText(value: unknown, allowBlank: boolean): value is string {
  return typeof value === "string" &&
    value.length >= 1 &&
    value.length <= 8000 &&
    (allowBlank || value.trim().length > 0);
}

function isKnownType(type: string): type is KnownEventType {
  return type === "message" || type === "edit" || type === "delete" || type === "forum.post" || type === "reaction" ||
    type === "read" || type === "tag" || type === "question" || type === "vote" || type === "joined" ||
    type === "left" || type === "chat.rename" || type === "chat.image" || type === "preference.set" ||
    type === "gallery.add" || type === "gallery.remove" || type === "profile.image" ||
    type === "reminder" || type === "lobby.join" || type === "joined" ||
    type === "left" || type === "chat.rename" || type === "preference.set" || type === "role.grant" ||
    type === "role.revoke" || type === "registry.set" || type === "profile.set" || type === "avatar";
}

function validMessagePayload(payload: Record<string, unknown>): KnownEnvelopeEvent | null {
  let attachments: { photo?: string; file?: string } | undefined;
  if (payload.attachments !== undefined) {
    if (!isRecord(payload.attachments)) return null;
    const { photo, file } = payload.attachments;
    if (!validAttachmentName(photo) || !validAttachmentName(file)) return null;
    if (photo !== undefined || file !== undefined) {
      attachments = {
        ...(photo === undefined ? {} : { photo: safeAttachmentName(photo, "Bild.png") }),
        ...(file === undefined ? {} : { file: safeAttachmentName(file, "Datei") }),
      };
    }
  }
  if (typeof payload.text !== "string" ||
      (!validText(payload.text, false) && !(payload.text === "" && attachments))) return null;
  let replyTo: { eventId: string; quote: string } | undefined;
  if (payload.replyTo !== undefined) {
    if (!isRecord(payload.replyTo) || !validReference(payload.replyTo.eventId)) return null;
    if (typeof payload.replyTo.quote !== "string" || payload.replyTo.quote.length > 200) return null;
    replyTo = { eventId: payload.replyTo.eventId, quote: payload.replyTo.quote };
  }
  return {
    id: "",
    type: "message",
    payload: {
      text: payload.text,
      ...(replyTo === undefined ? {} : { replyTo }),
      ...(attachments === undefined ? {} : { attachments }),
    },
  };
}

function validAttachmentName(value: unknown): value is string | undefined {
  return value === undefined || (typeof value === "string" && value.trim().length > 0 && value.length <= 120);
}

function validEditPayload(payload: Record<string, unknown>): KnownEnvelopeEvent | null {
  return validReference(payload.target) && validText(payload.text, true)
    ? { id: "", type: "edit", payload: { target: payload.target, text: payload.text } }
    : null;
}

function validDeletePayload(payload: Record<string, unknown>): KnownEnvelopeEvent | null {
  return validReference(payload.target)
    ? { id: "", type: "delete", payload: { target: payload.target } }
    : null;
}

function validReactionPayload(payload: Record<string, unknown>): KnownEnvelopeEvent | null {
  return validReference(payload.target) &&
    typeof payload.emoji === "string" &&
    payload.emoji.length >= 1 &&
    payload.emoji.length <= 16 &&
    typeof payload.active === "boolean"
    ? { id: "", type: "reaction", payload: { target: payload.target, emoji: payload.emoji, active: payload.active } }
    : null;
}

function validReadPayload(payload: Record<string, unknown>): KnownEnvelopeEvent | null {
  return validReference(payload.target)
    ? { id: "", type: "read", payload: { target: payload.target } }
    : null;
}

function validTogglePayload(type: "question" | "vote", payload: Record<string, unknown>): KnownEnvelopeEvent | null {
  if (type === "vote" && payload.value !== undefined && payload.value !== 1 && payload.value !== -1) return null;
  return validReference(payload.target) && typeof payload.active === "boolean"
    ? type === "vote" && (payload.value === 1 || payload.value === -1)
      ? { id: "", type, payload: { target: payload.target, active: payload.active, value: payload.value } }
      : { id: "", type, payload: { target: payload.target, active: payload.active } }
    : null;
}

/** ADR-013: a reminder; title and note are kept as sent, the due time is whole Unix milliseconds. */
function validReminderPayload(payload: Record<string, unknown>): KnownEnvelopeEvent | null {
  const { rid, title, due, note, state } = payload;
  if (
    !validId(rid) ||
    typeof title !== "string" || title.trim().length === 0 || title.length > 80 ||
    typeof due !== "number" || !Number.isSafeInteger(due) || due < 0 ||
    (note !== undefined && (typeof note !== "string" || note.length > 300)) ||
    (state !== "open" && state !== "done" && state !== "deleted")
  ) {
    return null;
  }
  return {
    id: "",
    type: "reminder",
    payload: note === undefined ? { rid, title, due, state } : { rid, title, due, note, state },
  };
}

function validTagPayload(payload: Record<string, unknown>): KnownEnvelopeEvent | null {
  if (!validReference(payload.target) || typeof payload.tag !== "string" || typeof payload.active !== "boolean") {
    return null;
  }
  const display = payload.tag.trim().normalize("NFC").replace(/\s+/g, " ");
  return display.length >= 1 && display.length <= 40
    ? { id: "", type: "tag", payload: { target: payload.target, tag: display, active: payload.active } }
    : null;
}

function validRenamePayload(payload: Record<string, unknown>): KnownEnvelopeEvent | null {
  if (typeof payload.name !== "string") return null;
  const name = payload.name.trim();
  return name.length >= 2 && name.length <= 100
    ? { id: "", type: "chat.rename", payload: { name } }
    : null;
}

function validPreferencePayload(payload: Record<string, unknown>): KnownEnvelopeEvent | null {
  const key = payload.key;
  if (
    (key !== "learning_status" && key !== "mute" && key !== "read_marker") ||
    (payload.chatId !== undefined && (!Number.isInteger(payload.chatId) || typeof payload.chatId !== "number")) ||
    !Object.hasOwn(payload, "value")
  ) {
    return null;
  }
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(payload.value);
  } catch {
    return null;
  }
  if (serialized === undefined || serialized.length > 2000) return null;
  return {
    id: "",
    type: "preference.set",
    payload: payload.chatId === undefined
      ? { key, value: payload.value }
      : { key, chatId: payload.chatId, value: payload.value },
  };
}

function validRolePayload(
  type: "role.grant" | "role.revoke",
  payload: Record<string, unknown>,
): KnownEnvelopeEvent | null {
  return isValidUserid(payload.userid)
    ? { id: "", type, payload: { userid: payload.userid } }
    : null;
}

function validRegistryPayload(payload: Record<string, unknown>): KnownEnvelopeEvent | null {
  const key = payload.key;
  if (typeof key !== "string" || key.length === 0 || !Object.hasOwn(payload, "value")) return null;
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(payload.value);
  } catch {
    return null;
  }
  return serialized !== undefined && serialized.length <= 2000
    ? { id: "", type: "registry.set", payload: { key, value: payload.value } }
    : null;
}

function validProfilePayload(payload: Record<string, unknown>): KnownEnvelopeEvent | null {
  const key = payload.key;
  if ((key !== "status" && key !== "bio") || typeof payload.value !== "string") return null;
  const maximumLength = key === "status" ? 80 : 500;
  return payload.value.length <= maximumLength
    ? { id: "", type: "profile.set", payload: { key, value: payload.value } }
    : null;
}

function validAvatarPayload(payload: Record<string, unknown>): KnownEnvelopeEvent | null {
  return payload.remove === undefined || typeof payload.remove === "boolean"
    ? { id: "", type: "avatar", payload: payload.remove === undefined ? {} : { remove: payload.remove } }
    : null;
}

function validPayload(type: KnownEventType, payload: Record<string, unknown>): KnownEnvelopeEvent | null {
  switch (type) {
    case "message": return validMessagePayload(payload);
    case "edit": return validEditPayload(payload);
    case "delete": return validDeletePayload(payload);
    case "forum.post": {
      const { chat, title, preview } = payload;
      return typeof chat === "number" && Number.isSafeInteger(chat) && chat > 0 &&
        typeof title === "string" && title.length >= 1 && title.length <= 100 &&
        typeof preview === "string" && preview.length <= 300
        ? { id: "", type, payload: { chat, title, preview } } : null;
    }
    case "reaction": return validReactionPayload(payload);
    case "read": return validReadPayload(payload);
    case "question":
    case "vote": return validTogglePayload(type, payload);
    case "reminder": return validReminderPayload(payload);
    case "tag": return validTagPayload(payload);
    case "joined":
    case "chat.image":
    case "left": return { id: "", type, payload: {} };
    case "gallery.add": {
      const { name } = payload;
      return typeof name === "string" && name.trim().length > 0 && name.length <= 120
        ? { id: "", type, payload: { name: name.trim() } } : null;
    }
    case "gallery.remove": return validGalleryImage(payload.image)
      ? { id: "", type, payload: { image: payload.image } } : null;
    case "profile.image": return payload.image === null || validGalleryImage(payload.image)
      ? { id: "", type, payload: { image: payload.image } } : null;
    case "chat.rename": return validRenamePayload(payload);
    case "preference.set": return validPreferencePayload(payload);
    case "role.grant":
    case "role.revoke": return validRolePayload(type, payload);
    case "registry.set": return validRegistryPayload(payload);
    case "profile.set": return validProfilePayload(payload);
    case "avatar": return validAvatarPayload(payload);
    case "lobby.join": return isLobbyJoinPayload(payload)
      ? { id: "", type: "lobby.join", payload: { chat: payload.chat, proof: payload.proof } }
      : null;
    default: return null;
  }
}

function validGalleryImage(value: unknown): value is string {
  return typeof value === "string" && value.length <= 256 && /^.+:[A-Za-z0-9-]{8,64}$/u.test(value);
}

export function encodeEvent(event: EnvelopeEvent): string {
  const output: { id: string; type: string; payload?: Record<string, unknown> } = {
    id: event.id,
    type: event.type,
  };
  if (Object.keys(event.payload).length > 0) output.payload = event.payload;
  return `cc1.${encodeBase64Url(encodeUtf8(JSON.stringify(output)))}`;
}

export function decodeText(text: string): DecodeResult {
  const version = /^cc(\d+)\./.exec(text);
  if (version && version[1] !== "1") return { ok: false, reason: "newer_version" };
  if (!text.startsWith("cc1.")) return { ok: false, reason: "not_cc1" };
  if (text.length > maximumTextLength) return { ok: false, reason: "too_long" };

  const bytes = decodeBase64Url(text.slice(4));
  if (bytes === null || bytes.length === 0) return { ok: false, reason: "bad_base64" };
  const json = decodeUtf8(bytes);
  if (json === null) return { ok: false, reason: "bad_utf8" };

  let value: unknown;
  try {
    value = JSON.parse(json) as unknown;
  } catch {
    return { ok: false, reason: "bad_json" };
  }
  if (!isRecord(value)) return { ok: false, reason: "not_object" };
  if (!validId(value.id)) return { ok: false, reason: "bad_id" };
  if (typeof value.type !== "string" || !typePattern.test(value.type)) return { ok: false, reason: "bad_type" };
  const payload = value.payload === undefined ? {} : value.payload;
  if (!isRecord(payload) || hasForbiddenKey(payload)) return { ok: false, reason: "bad_payload" };

  return { ok: true, event: { id: value.id, type: value.type, payload } };
}

export function validateEvent(decoded: DecodedEnvelopeEvent): ValidationResult {
  if (!isKnownType(decoded.type)) return { ok: true, event: decoded, known: false };
  const validated = validPayload(decoded.type, decoded.payload);
  if (validated === null) return { ok: false, reason: "bad_payload" };
  return {
    ok: true,
    event: { ...validated, id: decoded.id },
    known: true,
  };
}
