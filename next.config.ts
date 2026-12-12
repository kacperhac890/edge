import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

// GitHub Pages: a static snapshot of every view, built by .github/workflows/pages.yml.
const staticSite = process.env.NEXT_PUBLIC_EDGE_STATIC === "1";
const basePath = process.env.EDGE_BASE_PATH || undefined;

const nextConfig: NextConfig = {
  ...(staticSite ? { output: "export" as const, basePath, trailingSlash: true, images: { unoptimized: true } } : {}),
  // EDGE is a request-time analytics app: every view reads the latest analysis
  // run from the database, so pages render dynamically (no Cache Components).
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  // SQL migrations are read from disk when the database connects.
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*"] },
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Static hosting serves no custom headers; with a server they go on every response.
  ...(staticSite
    ? {}
    : {
        async headers() {
          return [{ source: "/:path*", headers: securityHeaders }];
        },
      }),
};

export default nextConfig;
