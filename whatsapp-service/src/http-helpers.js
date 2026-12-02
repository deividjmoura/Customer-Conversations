import { timingSafeEqual } from "node:crypto";

export function matchesBearerToken(header, token) {
  if (typeof token !== "string" || token.length === 0) return false;
  const supplied = Buffer.from(typeof header === "string" ? header : "");
  const expected = Buffer.from(`Bearer ${token}`);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function promiseWithTimeout(promise, timeoutMs) {
  let timer;
  // Registra um handler de segurança na promise original ANTES da race. Se o
  // timeout vencer a corrida, a operação continua em background; sem este
  // handler, uma rejeição tardia se tornaria unhandled (podendo derrubar o
  // processo ou gerar falha fantasma). O motivo real continua sendo o reject
  // do timeout, retornado ao caller.
  promise.catch(() => {});
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("operation_timeout")), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}
