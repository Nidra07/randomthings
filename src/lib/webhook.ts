import crypto from "node:crypto";

export function signWebhookPayload(rawBody: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}

export function verifyHmacSignature(rawBody: string, signature: string, secret: string): boolean {
  if (!signature) return false;
  const expected = signWebhookPayload(rawBody, secret);
  const a = Buffer.from(signature, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
