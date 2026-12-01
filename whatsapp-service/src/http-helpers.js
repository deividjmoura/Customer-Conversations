import { timingSafeEqual } from "node:crypto";

export function matchesBearerToken(header, token) {
  if (typeof token !== "string" || token.length === 0) return false;
  const supplied = Buffer.from(typeof header === "string" ? header : "");
  const expected = Buffer.from(`Bearer ${token}`);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function promiseWithTimeout(promise, timeoutMs) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("operation_timeout")), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}
