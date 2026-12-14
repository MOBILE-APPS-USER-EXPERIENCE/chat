import { voiceAttachment, voiceFormat } from "./message-voice-format";

it("packages a recording as a regular file attachment", () => {
  expect(voiceAttachment("YWJj", "wav")).toEqual({
    name: "Sprachnachricht.wav",
    uri: "data:application/octet-stream;base64,YWJj",
  });
  expect(voiceFormat("Sprachnachricht.wav")).toEqual({ extension: "wav", mimeType: "audio/wav" });
  expect(voiceFormat("Sprachnachricht.html")).toBeUndefined();
  expect(() => voiceAttachment("", "m4a")).toThrow("Die Aufnahme ist leer.");
});
