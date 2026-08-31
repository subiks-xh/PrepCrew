import type { NextConfig } from "next";

/**
 * Preview sandboxes serve this app from a proxied host, so the dev server has
 * to accept those origins instead of rejecting them as cross-origin.
 */
const allowedDevOrigins = [
  "*.e2b.app",
  "*.localhost",
  ...(process.env.ALLOWED_DEV_ORIGINS?.split(",").map((o) => o.trim()).filter(Boolean) ?? []),
];

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  // Self-contained server bundle — what the Dockerfile ships.
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  allowedDevOrigins,

  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },

  serverExternalPackages: ["pg"],
};

export default nextConfig;
