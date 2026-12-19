import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // AgencyOS pages are per-user, permission-filtered and backed by RLS, so they
  // are rendered dynamically on every request. Cache Components is left off.
  poweredByHeader: false,
  devIndicators: { position: "bottom-right" },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  images: {
    remotePatterns: [{ protocol: "https", hostname: "*.supabase.co" }],
  },
};

export default nextConfig;
