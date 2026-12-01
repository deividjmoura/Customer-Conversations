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
  const authDir = process.env.WHATSAPP_AUTH_DIR || "/app/data/whatsapp-auth";
  const pairPhone = process.env.WHATSAPP_PAIR_PHONE?.replace(/\D/g, "") || null;

  if (!/^https:\/\//.test(supabaseUrl)) throw new Error("SUPABASE_URL must use HTTPS");
  if (!/^[0-9a-f-]{36}$/i.test(connectionId)) throw new Error("WHATSAPP_CONNECTION_ID must be a UUID");
  if (pairPhone && !/^\d{10,15}$/.test(pairPhone)) throw new Error("WHATSAPP_PAIR_PHONE must include country code and digits only");

  return { enabled, supabaseUrl, serviceRoleKey, connectionId, authDir, pairPhone };
}
