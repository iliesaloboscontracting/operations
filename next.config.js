/** @type {import('next').NextConfig} */
const nextConfig = {
  // No next/image anywhere; the optimiser is off as well as refused in
  // middleware (Next 14 security holes, Oct 2026 - kept on Next 15).
  images: { unoptimized: true },
  // Sends phone alerts (lib/push.ts); loaded by Node as-is, not bundled.
  // (Next 15: was experimental.serverComponentsExternalPackages. The
  // instrumentation hook - src/instrumentation.ts - is on by default now.)
  // unpdf (document search, LCI phase 6): its bundled pdf.js is loaded by Node as-is.
  // The AWS SDK (large uploads, 10 Nov 2026 - the media bucket): server only, loaded by Node as-is.
  serverExternalPackages: ["web-push", "unpdf", "@aws-sdk/client-s3", "@aws-sdk/s3-request-presigner"],
  // SEC-009 (27 Oct 2026): no "X-Powered-By: Next.js".
  poweredByHeader: false,
  // SEC-009: on every response. SAMEORIGIN (not DENY) because our own pages show files in frames; the camera,
  // microphone and location stay allowed for our own pages (receipt photos, sign-in GPS on links).
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(self)" },
        ],
      },
      // VSL-009 (Ilies approved 16 Dec 2026): the client's "Send to client to sign" page and its API are never indexed.
      { source: "/site/vsign/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }] },
      { source: "/api/site/vsign/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }] },
    ];
  },
};

module.exports = nextConfig;
