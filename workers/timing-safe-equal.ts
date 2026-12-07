type SubtleWithTimingSafeEqual = SubtleCrypto & {
  timingSafeEqual?: (a: ArrayBuffer | ArrayBufferView, b: ArrayBuffer | ArrayBufferView) => boolean;
};

const encoder = new TextEncoder();

export function timingSafeEqual(a: string, b: string): boolean {
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const maxLength = Math.max(aBytes.length, bBytes.length, 1);
  const left = new Uint8Array(maxLength);
  const right = new Uint8Array(maxLength);
  left.set(aBytes);
  right.set(bBytes);

  const subtle = globalThis.crypto?.subtle as SubtleWithTimingSafeEqual | undefined;
  if (typeof subtle?.timingSafeEqual === "function") {
    return subtle.timingSafeEqual(left, right) && aBytes.length === bBytes.length;
  }

  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLength; i += 1) {
    diff |= left[i]! ^ right[i]!;
  }
  return diff === 0;
}
