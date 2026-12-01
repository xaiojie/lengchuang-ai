const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHORT_ID_RE = /^[A-Za-z0-9_-]{22}$/;
const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/**
 * Encodes a standard 36-char UUID into a lossless 22-char URL-safe base64url string.
 * Non-UUID IDs are returned unchanged.
 */
export function encodeShortUuid(value: string): string {
  const trimmed = value.trim();
  if (!UUID_RE.test(trimmed)) return trimmed;
  const hex = trimmed.replace(/-/g, "").toLowerCase();
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  let out = "";
  for (let i = 0; i < 15; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64_ALPHABET[(n >> 18) & 63];
    out += B64_ALPHABET[(n >> 12) & 63];
    out += B64_ALPHABET[(n >> 6) & 63];
    out += B64_ALPHABET[n & 63];
  }
  // 16th byte (8 bits) -> 2 base64url chars (6 + 2 bits)
  const last = bytes[15];
  out += B64_ALPHABET[(last >> 2) & 63];
  out += B64_ALPHABET[(last & 3) << 4];
  return out;
}

/**
 * Decodes a 22-char base64url short ID back into a standard lowercase UUID.
 * Existing UUIDs or non-matching strings are returned unchanged for backward compatibility.
 */
export function decodeShortUuid(value: string): string {
  const trimmed = value.trim();
  if (UUID_RE.test(trimmed)) return trimmed.toLowerCase();
  if (!SHORT_ID_RE.test(trimmed)) return trimmed;

  const vals = new Uint8Array(22);
  for (let i = 0; i < 22; i++) {
    const idx = B64_ALPHABET.indexOf(trimmed[i]);
    if (idx < 0) return trimmed;
    vals[i] = idx;
  }
  const bytes = new Uint8Array(16);
  let bi = 0;
  for (let i = 0; i < 20; i += 4) {
    const n = (vals[i] << 18) | (vals[i + 1] << 12) | (vals[i + 2] << 6) | vals[i + 3];
    bytes[bi++] = (n >> 16) & 0xff;
    bytes[bi++] = (n >> 8) & 0xff;
    bytes[bi++] = n & 0xff;
  }
  // Last 2 chars hold the 16th byte; ensure unused lower 4 bits are zero to avoid ambiguity
  if ((vals[21] & 0x0f) !== 0) return trimmed;
  bytes[15] = ((vals[20] & 0x3f) << 2) | ((vals[21] >> 4) & 0x03);

  let hex = "";
  for (let i = 0; i < 16; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
