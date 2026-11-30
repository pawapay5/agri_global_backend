import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

/** next/image pattern for the storage origin (keeps its scheme and port), or none if it isn't a valid http(s) URL. */
function storagePattern(raw: string | undefined) {
  try {
    const u = new URL(raw ?? "");
    if (u.protocol !== "http:" && u.protocol !== "https:") return [];
    return [{ protocol: u.protocol.slice(0, -1) as "http" | "https", hostname: u.hostname, ...(u.port ? { port: u.port } : {}) }];
  } catch {
    return [];
  }
}

const nextConfig: NextConfig = {
  // Self-contained server for the Docker image (Coolify). Traced from the monorepo root so workspace deps resolve.
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../../", import.meta.url)),
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "**.amazonaws.com" },
      { protocol: "https", hostname: "cdn.agriprice.app" },
      { protocol: "http", hostname: "localhost", port: "9000" },
      // Self-hosted MinIO/S3 domain (Coolify), passed as a build arg.
      ...(process.env.IMAGES_HOST ? [{ protocol: "https" as const, hostname: process.env.IMAGES_HOST.replace(/^https?:\/\//, "") }] : []),
      // The storage address with its own scheme, so an http:// storage domain works too.
      ...storagePattern(process.env.IMAGES_ORIGIN),
    ],
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=(self)" },
      ],
    }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withNextIntl(nextConfig);
