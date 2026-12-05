/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Hosts de preview em desenvolvimento (proxy do ambiente); não afeta o build de produção.
  allowedDevOrigins: ["*.e2b.app"],
  // ESLint não é obrigatório para o build de produção deste projeto.
  eslint: {
    ignoreDuringBuilds: true,
  },
  // Only the project's Supabase Storage host is required for remote avatars.
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "wbgjnkfeiwnwsmrfckpw.supabase.co", pathname: "/storage/v1/object/public/**" },
    ],
  },
  async headers() {
    const connectOrigins = new Set([
      "'self'",
      "https:",
      "wss://wbgjnkfeiwnwsmrfckpw.supabase.co",
    ]);
    if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
      try {
        const parsed = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
        if (parsed.protocol === "https:" && parsed.host) {
          connectOrigins.add(`wss://${parsed.host}`);
        } else if (parsed.protocol === "http:" && parsed.host) {
          connectOrigins.add(`ws://${parsed.host}`);
        }
      } catch {
        // Ignore malformed URL at build/runtime header evaluation.
      }
    }
    const preview = process.env.NODE_ENV === "development" && process.env.ARENA_PREVIEW === "1";
    return [
      {
        // Cabeçalhos de segurança para toda a aplicação. O CSP permite
        // scripts/estilos inline (padrão do Next.js/React), mídia assinada do
        // Supabase Storage, conexões HTTPS necessárias à aplicação e WebSocket
        // apenas para o host configurado do Supabase Realtime.
        source: "/(.*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value:
              `default-src 'self'; img-src 'self' data: https:; media-src 'self' blob: https:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}; connect-src ${[...connectOrigins].join(" ")}; frame-ancestors ${preview ? "https://arena.ai https://*.arena.ai https://*.e2b.app" : "'none'"}; base-uri 'self'; form-action 'self'`,
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          ...(!preview ? [{ key: "X-Frame-Options", value: "DENY" }] : []),
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "microphone=(self), camera=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
          { key: "X-DNS-Prefetch-Control", value: "off" },
          ...(!preview ? [{ key: "Cross-Origin-Opener-Policy", value: "same-origin" }] : []),
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
        ],
      },
    ];
  },
};

export default nextConfig;
