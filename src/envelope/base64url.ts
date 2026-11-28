const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function encodeBase64Url(bytes: Uint8Array): string {
  let encoded = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index];
    const hasSecond = index + 1 < bytes.length;
    const hasThird = index + 2 < bytes.length;
    const second = hasSecond ? bytes[index + 1] : 0;
    const third = hasThird ? bytes[index + 2] : 0;

    encoded += alphabet[first >> 2];
    encoded += alphabet[((first & 0x03) << 4) | (second >> 4)];
    if (hasSecond) encoded += alphabet[((second & 0x0f) << 2) | (third >> 6)];
    if (hasThird) encoded += alphabet[third & 0x3f];
  }
  return encoded;
}

export function decodeBase64Url(value: string): Uint8Array | null {
  if (value.length === 0) return new Uint8Array(0);
  if (value.length % 4 === 1 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    return null;
  }

  const output: number[] = [];
  let accumulator = 0;
  let bitCount = 0;
  for (const character of value) {
    const digit = alphabet.indexOf(character);
    if (digit < 0) return null;
    accumulator = (accumulator << 6) | digit;
    bitCount += 6;
    if (bitCount >= 8) {
      bitCount -= 8;
      output.push((accumulator >> bitCount) & 0xff);
    }
  }

  if (bitCount > 0 && (accumulator & ((1 << bitCount) - 1)) !== 0) return null;
  return Uint8Array.from(output);
}
