import * as ed from "@noble/ed25519";

const encoder = new TextEncoder();

/**
 * Expand QQ Bot AppSecret to a 32-byte Ed25519 seed per QQ Open Platform spec.
 */
export function deriveEd25519Seed(secret: string): Uint8Array {
  if (!secret) {
    throw new Error("QQ AppSecret 不能为空");
  }
  let expanded = secret;
  while (encoder.encode(expanded).length < 32) {
    expanded += secret;
  }
  return encoder.encode(expanded).slice(0, 32);
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim();
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    return null;
  }
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Sign QQ Webhook URL validation challenge (op=13).
 * Message to sign = UTF-8(eventTs + plainToken).
 */
export async function signQQValidation(
  secret: string,
  eventTs: string,
  plainToken: string
): Promise<string> {
  const seed = deriveEd25519Seed(secret);
  const message = encoder.encode(`${eventTs}${plainToken}`);
  const sig = await ed.signAsync(message, seed);
  return bytesToHex(sig);
}

/**
 * Verify incoming QQ Webhook request signature.
 * Signed payload = UTF-8(X-Signature-Timestamp + rawBody).
 */
export async function verifyQQWebhookSignature(
  secret: string,
  signatureHex: string,
  timestamp: string,
  rawBody: string
): Promise<boolean> {
  if (!secret || !signatureHex || !timestamp) {
    return false;
  }
  const sigBytes = hexToBytes(signatureHex);
  if (!sigBytes || sigBytes.length !== 64) {
    return false;
  }
  try {
    const seed = deriveEd25519Seed(secret);
    const publicKey = await ed.getPublicKeyAsync(seed);
    const message = encoder.encode(`${timestamp}${rawBody}`);
    return await ed.verifyAsync(sigBytes, message, publicKey);
  } catch {
    return false;
  }
}
