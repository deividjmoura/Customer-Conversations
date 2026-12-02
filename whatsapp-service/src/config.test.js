import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "./config.js";

const LEGACY_ID = "11111111-1111-4111-8111-111111111111";
const SECOND_ID = "203311c6-34d2-49d0-a2f7-b8cd9b22f632";

function withEnv(values, run) {
  const snapshot = { ...process.env };
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return run();
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!(key in snapshot)) delete process.env[key];
    }
    Object.assign(process.env, snapshot);
  }
}

test("serviço desligado não exige variáveis e mantém multi-sessão", () => {
  withEnv({ WHATSAPP_CONNECT_ENABLED: undefined, WHATSAPP_MULTI_SESSION: undefined }, () => {
    const config = loadConfig();
    assert.equal(config.enabled, false);
    assert.equal(config.multiSession, true);
  });
});

test("multi-sessão é o padrão e dispensa WHATSAPP_CONNECTION_ID", () => {
  withEnv(
    {
      WHATSAPP_CONNECT_ENABLED: "true",
      WHATSAPP_CONNECTION_ID: undefined,
      WHATSAPP_MULTI_SESSION: undefined,
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-role",
      WHATSAPP_PAIRING_TOKEN: "x".repeat(40),
      WHATSAPP_AUTH_DIR: "/data/auth",
    },
    () => {
      const config = loadConfig();
      assert.equal(config.multiSession, true);
      assert.equal(config.connectionId, null);
      assert.equal(config.authDir, "/data/auth");
    },
  );
});

test("WHATSAPP_MULTI_SESSION=false exige uma conexão configurada", () => {
  withEnv(
    {
      WHATSAPP_CONNECT_ENABLED: "true",
      WHATSAPP_CONNECTION_ID: undefined,
      WHATSAPP_MULTI_SESSION: "false",
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-role",
      WHATSAPP_PAIRING_TOKEN: "x".repeat(40),
    },
    () => {
      assert.throws(() => loadConfig(), /WHATSAPP_CONNECTION_ID is required/);
    },
  );
});

test("lista de conexões gerenciadas é validada", () => {
  withEnv(
    {
      WHATSAPP_CONNECT_ENABLED: "true",
      WHATSAPP_MULTI_SESSION: "true",
      WHATSAPP_CONNECTION_ID: LEGACY_ID,
      WHATSAPP_MANAGED_CONNECTION_IDS: `${LEGACY_ID}, ${SECOND_ID}`,
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-role",
      WHATSAPP_PAIRING_TOKEN: "x".repeat(40),
    },
    () => {
      const config = loadConfig();
      assert.deepEqual(config.managedConnectionIds, [LEGACY_ID, SECOND_ID]);
    },
  );
  withEnv(
    {
      WHATSAPP_CONNECT_ENABLED: "true",
      WHATSAPP_MULTI_SESSION: "true",
      WHATSAPP_CONNECTION_ID: LEGACY_ID,
      WHATSAPP_MANAGED_CONNECTION_IDS: "not-a-uuid",
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-role",
      WHATSAPP_PAIRING_TOKEN: "x".repeat(40),
    },
    () => {
      assert.throws(() => loadConfig(), /WHATSAPP_MANAGED_CONNECTION_IDS/);
    },
  );
});
