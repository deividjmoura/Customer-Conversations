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
    return [
      {
        // Cabeçalhos de segurança para toda a aplicação. O CSP permite
        // scripts/estilos inline (padrão do Next.js/React), conexões HTTPS
        // necessárias à aplicação e WebSocket apenas para o Supabase Realtime.
        source: "/(.*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value:
              "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self' https: wss://wbgjnkfeiwnwsmrfckpw.supabase.co; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
        ],
      },
    ];
  },
};

export default nextConfig;
