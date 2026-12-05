import { randomUUID } from "node:crypto";

const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;

const SENSITIVE_KEY_PATTERN =
  /^(authorization|cookie|set-cookie|apikey|api_key|token|pairing_token|pairingtoken|secret|password|service_role|servicerolekey|content|text|body|caption|base64|phone|phone_number|customer_phone|email)$/i;

const JWT_OR_BEARER_PATTERN = /\b(Bearer\s+[A-Za-z0-9._~+/-]+=*|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/gi;
const JID_PHONE_PATTERN = /\b[1-9][0-9]{7,14}@(s\.whatsapp\.net|c\.us)\b/gi;
const E164_PHONE_PATTERN = /\+[1-9][0-9]{8,14}\b/g;
const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;

export function sanitizeString(value: string): string {
  return value
    .replace(JWT_OR_BEARER_PATTERN, "[REDACTED_TOKEN]")
    .replace(JID_PHONE_PATTERN, "[REDACTED_JID]")
    .replace(E164_PHONE_PATTERN, "[REDACTED_PHONE]")
    .replace(EMAIL_PATTERN, "[REDACTED_EMAIL]");
}

export function redactSensitiveFields(input: unknown, depth = 0): unknown {
  if (depth > 6) return "[MAX_DEPTH]";
  if (input === null || input === undefined) return input;
  if (typeof input === "string") return sanitizeString(input);
  if (typeof input === "number" || typeof input === "boolean") return input;
  if (Array.isArray(input)) {
    return input.slice(0, 50).map((item) => redactSensitiveFields(item, depth + 1));
  }
  if (input instanceof Error) {
    return {
      name: input.name,
      message: sanitizeString(input.message),
    };
  }
  if (typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactSensitiveFields(val, depth + 1);
      }
    }
    return out;
  }
  return String(input);
}

export function resolveRequestId(request?: { headers?: { get(name: string): string | null } } | null): string {
  const raw = request?.headers?.get("x-request-id")?.trim();
  if (raw && SAFE_REQUEST_ID.test(raw)) return raw;
  return randomUUID();
}

export type LogLevel = "info" | "warn" | "error";

export function logStructured(level: LogLevel, event: string, context: Record<string, unknown> = {}): string {
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(redactSensitiveFields(context) as Record<string, unknown>),
  };
  const serialized = JSON.stringify(entry);
  if (level === "error") console.error(serialized);
  else if (level === "warn") console.warn(serialized);
  else console.info(serialized);
  return serialized;
}
