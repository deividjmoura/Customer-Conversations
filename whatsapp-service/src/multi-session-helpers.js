import { join } from "node:path";

export function isSafeConnectionId(value) {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function normalizePairingPhone(value) {
  return String(value || "").replace(/\D/g, "");
}

export function resolveConnectionAuthDirectory(authDir, primaryConnectionId, connectionId) {
  if (!isSafeConnectionId(connectionId)) {
    throw new Error("Invalid WhatsApp connection ID.");
  }
  return connectionId === primaryConnectionId
    ? authDir
    : join(`${authDir}.connections`, connectionId);
}
