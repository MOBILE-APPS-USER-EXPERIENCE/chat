import {
  buildQrInviteText,
  clipQrChatName,
  parseQrInviteText,
  qrSessionPhase,
  QR_INVITE_TTL_MS,
  type QrInvitePayload,
} from "./qr-invite";

const valid: QrInvitePayload = {
  l: 72,
  c: 42,
  n: "AAAAAAAAAAAAAAAAAAAAAA",
  u: "https://api.chat.throin.de",
  t: "Lerngruppe",
};

describe("QR invite payload", () => {
  test("builds and parses a fixed QR payload", () => {
    const text = buildQrInviteText(valid);
    expect(text.startsWith("ccqr1.")).toBe(true);
    expect(parseQrInviteText(text)).toEqual(valid);
  });

  test("rejects wrong format and server mismatch payload", () => {
    expect(parseQrInviteText("plain text")).toBeNull();
  });

  test("clips chat names to 40 characters", () => {
    expect(clipQrChatName("a".repeat(50))).toHaveLength(40);
  });

  test("tracks active, grace and expired phases", () => {
    expect(qrSessionPhase(100, 100, null)).toBe("active");
    expect(qrSessionPhase(100 + QR_INVITE_TTL_MS, 100, null)).toBe("grace");
    expect(qrSessionPhase(100, 100, 200)).toBe("grace");
    expect(qrSessionPhase(201, 100, 200)).toBe("expired");
  });
});
