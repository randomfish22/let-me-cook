const isDev = process.env.NODE_ENV !== "production";

/**
 * Content Security Policy. Next.js injects small inline scripts for hydration, so scripts
 * need 'unsafe-inline' (a nonce setup would remove it, at the cost of static rendering).
 * Images allow any https host because older profiles may point an avatar at another site.
 * Google sign-in redirects through accounts.google.com.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? " ws:" : ""}`,
  "frame-ancestors 'none'",
  "form-action 'self' https://accounts.google.com",
  "base-uri 'self'",
  "object-src 'none'",
  ...(isDev ? [] : ["upgrade-insecure-requests"]),
].join("; ");

/** Sent on every response. See docs/DEPLOY.md, "Security headers". */
export const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // Two years, all subdomains. Browsers ignore it over plain http (local dev).
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

/** @type {import('next').NextConfig} */
export default {
  transpilePackages: ["@letmecook/core", "@letmecook/contract", "@letmecook/importer"],
  // Source files use NodeNext-style ".js" import specifiers that point at ".ts" files.
  webpack(config) {
    config.resolve.extensionAlias = { ".js": [".ts", ".tsx", ".js"] };
    return config;
  },
  serverExternalPackages: ["postgres"],
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // API responses are per-user; never let a shared cache keep them. Photos set their own long cache.
      { source: "/api/:path((?!v1/photos/).*)", headers: [{ key: "Cache-Control", value: "no-store" }] },
    ];
  },
};
