import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Verificação criptográfica em tempo constante de assinatura HMAC-SHA256
 * sobre o corpo bruto da requisição (formato `sha256=<hex>` ou `<hex>`).
 */
export function verifyHmacSignature(
  rawBody: string | Buffer,
  signatureHeader: string | null | undefined,
  secret: string | null | undefined,
): boolean {
  if (!secret || secret.length < 16 || typeof signatureHeader !== "string") {
    return false;
  }
  const normalized = signatureHeader.trim().replace(/^sha256=/i, "");
  if (!/^[0-9a-f]{64}$/i.test(normalized)) {
    return false;
  }
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const provided = Buffer.from(normalized, "hex");
  if (expected.length !== provided.length) return false;
  return timingSafeEqual(expected, provided);
}

/**
 * Comparação em tempo constante para tokens de serviço/healthcheck.
 */
export function constantTimeTokenEquals(
  authorizationHeader: string | null | undefined,
  expectedToken: string | null | undefined,
): boolean {
  if (!expectedToken || expectedToken.length < 16 || typeof authorizationHeader !== "string") {
    return false;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());
  if (!match) return false;
  const providedBuf = Buffer.from(match[1], "utf8");
  const expectedBuf = Buffer.from(expectedToken, "utf8");
  if (providedBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(providedBuf, expectedBuf);
}
