import { describe, expect, it } from "vitest";
import {
  deriveEd25519Seed,
  signQQValidation,
  verifyQQWebhookSignature,
} from "../src/qq/signature";

describe("QQ Webhook Ed25519 signature", () => {
  const secret = "short_secret_123";

  it("expands short AppSecret to 32 bytes deterministically", () => {
    const seed = deriveEd25519Seed(secret);
    expect(seed.length).toBe(32);
    expect(new TextDecoder().decode(seed)).toBe(
      "short_secret_123short_secret_123"
    );
  });

  it("signs op=13 validation and verifies webhook requests", async () => {
    const ts = "1735000000";
    const plainToken = "abc123plainToken";
    const sig = await signQQValidation(secret, ts, plainToken);
    expect(sig).toMatch(/^[0-9a-f]{128}$/);

    // Verify using the same algorithm (timestamp + body)
    const ok = await verifyQQWebhookSignature(secret, sig, ts, plainToken);
    expect(ok).toBe(true);

    // Tampered body or wrong secret must fail
    const tampered = await verifyQQWebhookSignature(
      secret,
      sig,
      ts,
      plainToken + "x"
    );
    expect(tampered).toBe(false);

    const wrongSecret = await verifyQQWebhookSignature(
      "another_secret",
      sig,
      ts,
      plainToken
    );
    expect(wrongSecret).toBe(false);
  });
});
