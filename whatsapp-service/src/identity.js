// Match the authenticated WhatsApp account using a phone-number JID only.
// A LID is never accepted as proof of phone ownership.
function phoneFromJid(value) {
  const match = /^(\d+)(?::\d+)?@(s\.whatsapp\.net|c\.us)$/i.exec(String(value || "").trim());
  return match?.[1] || null;
}

export function ownerIdentityMatchesPhone(jids, configuredPhone) {
  const expected = String(configuredPhone || "").replace(/\D/g, "");
  if (!/^\d{10,15}$/.test(expected)) return false;

  const accepted = new Set([expected]);
  // Brazilian mobile JIDs may appear with or without the ninth digit.
  if (/^55\d{2}9\d{8}$/.test(expected)) {
    accepted.add(expected.slice(0, 4) + expected.slice(5));
  }

  return (Array.isArray(jids) ? jids : []).some((jid) => {
    const candidate = phoneFromJid(jid);
    if (!candidate) return false;
    if (accepted.has(candidate)) return true;
    // If the stored number is the older 12-digit Brazilian form, accept
    // the current 13-digit JID form too.
    if (/^55\d{2}\d{8}$/.test(expected)) {
      return candidate === expected.slice(0, 4) + "9" + expected.slice(4);
    }
    return false;
  });
}
