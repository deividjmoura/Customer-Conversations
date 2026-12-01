/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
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
};

export default nextConfig;
