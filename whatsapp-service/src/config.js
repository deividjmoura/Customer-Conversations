function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export function loadConfig() {
  const enabled = process.env.WHATSAPP_CONNECT_ENABLED === "true";
  if (!enabled) return { enabled: false };

  const supabaseUrl = required("SUPABASE_URL").replace(/\/$/, "");
  const serviceRoleKey = required("SUPABASE_SERVICE_ROLE_KEY");
  const connectionId = required("WHATSAPP_CONNECTION_ID");
  const pairingToken = required("WHATSAPP_PAIRING_TOKEN");
  const authDir = process.env.WHATSAPP_AUTH_DIR || "/app/data/whatsapp-auth";

  if (!/^https:\/\//.test(supabaseUrl)) throw new Error("SUPABASE_URL must use HTTPS");
  if (!/^[0-9a-f-]{36}$/i.test(connectionId)) throw new Error("WHATSAPP_CONNECTION_ID must be a UUID");
  if (pairingToken.length < 32) throw new Error("WHATSAPP_PAIRING_TOKEN must contain at least 32 characters");

  return { enabled, supabaseUrl, serviceRoleKey, connectionId, pairingToken, authDir };
}
