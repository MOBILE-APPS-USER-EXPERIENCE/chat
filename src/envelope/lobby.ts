export interface LobbyJoinPayload {
  chat: number;
  proof: string;
}

export function isLobbyJoinPayload(value: unknown): value is LobbyJoinPayload {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const payload = value as Record<string, unknown>;
  return Number.isSafeInteger(payload.chat) &&
    (payload.chat as number) > 0 &&
    typeof payload.proof === "string" &&
    /^[0-9a-f]{64}$/.test(payload.proof);
}

export function buildLobbyJoinPayload(chat: number, proof: string): LobbyJoinPayload {
  if (!Number.isSafeInteger(chat) || chat <= 0) throw new RangeError("Chat-ID muss positiv sein.");
  if (!/^[0-9a-f]{64}$/.test(proof)) throw new RangeError("Lobby-Proof ist ungültig.");
  return { chat, proof };
}

export async function computeLobbyProof(
  lobbyId: number,
  chatId: number,
  nonce: string,
  userHash: string,
  digest: (text: string) => Promise<string>,
): Promise<string> {
  if (!Number.isSafeInteger(lobbyId) || lobbyId <= 0 ||
      !Number.isSafeInteger(chatId) || chatId <= 0 ||
      typeof nonce !== "string" || nonce.length === 0 ||
      typeof userHash !== "string" || userHash.length === 0) {
    throw new RangeError("Lobby-Proof-Eingaben sind ungültig.");
  }
  return digest(`ccqr1:${lobbyId}:${chatId}:${nonce}:${userHash}`);
}
