/** Encodes mono samples as a 16-bit PCM WAV file. */
export function encodeVoiceWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const dataLength = samples.length * 2;
  const wav = new ArrayBuffer(44 + dataLength);
  const header = new DataView(wav);
  header.setUint32(0, 0x52494646); // RIFF
  header.setUint32(4, wav.byteLength - 8, true);
  header.setUint32(8, 0x57415645); // WAVE
  header.setUint32(12, 0x666d7420); // fmt
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true); // PCM
  header.setUint16(22, 1, true); // One channel
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  header.setUint32(36, 0x64617461); // data
  header.setUint32(40, dataLength, true);
  samples.forEach((value, index) => {
    const sample = Math.max(-1, Math.min(1, value));
    header.setInt16(44 + index * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  });
  return wav;
}
