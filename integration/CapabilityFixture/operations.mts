export function runOperation(encoded: string, offset: bigint) {
  if (encoded.startsWith("add:")) return { ok: true, value: String(BigInt(encoded.slice(4)) + offset) };
  if (encoded.startsWith("reject:")) return { ok: false, error: encoded.slice(7) };
  throw new TypeError("Unknown encoded operation");
}
