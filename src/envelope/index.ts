export { buildEventText } from "./build";
export { decodeText, encodeEvent, validateEvent } from "./codec";
export { buildChatName, chatHeaderOf, normalizeTag, parseChatHeader, tagKey } from "./header";
export { decodeLegacyText } from "./legacyText";
export { projectChat } from "./projector";
export { isReference, legacyReference } from "./reference";
export { strictInfoOf } from "./strictInfo";
export type { StrictChatLike, StrictInfo } from "./strictInfo";
export type * from "./types";
