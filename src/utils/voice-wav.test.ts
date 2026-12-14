import { encodeVoiceWav } from "./voice-wav";

it("writes a mono PCM WAV header and clamps samples to the signed 16-bit range", () => {
  const wav = new DataView(encodeVoiceWav(new Float32Array([-2, 0, 2]), 16_000));
  expect(wav.getUint32(0)).toBe(0x52494646);
  expect(wav.getUint32(4, true)).toBe(wav.byteLength - 8);
  expect(wav.getUint16(20, true)).toBe(1);
  expect(wav.getUint16(22, true)).toBe(1);
  expect(wav.getUint32(24, true)).toBe(16_000);
  expect(wav.getUint32(40, true)).toBe(6);
  expect(wav.getInt16(44, true)).toBe(-32768);
  expect(wav.getInt16(46, true)).toBe(0);
  expect(wav.getInt16(48, true)).toBe(32767);
});
