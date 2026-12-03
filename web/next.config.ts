import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // All route handlers that use node:sqlite must declare runtime: "nodejs" explicitly.
  // Do NOT set a global serverExternalPackages override here — Next 16 resolves
  // node: built-ins correctly when the route handler sets its own runtime.
  serverExternalPackages: ["@huggingface/transformers", "onnxruntime-node", "sharp"],

  // Prevent Turbopack from tracing heavy local directories.
  // Note: paths must not navigate above the project root (no ../).
  outputFileTracingExcludes: {
    "**/*": [
      ".data/**",
      ".cache/**",
    ],
  },

  async headers() {
    const publicOrigin = process.env.PUBLIC_ORIGIN?.trim();
    const isHttpsOrigin = publicOrigin?.startsWith("https://") ?? false;
    const securityHeaders = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
      {
        key: "Permissions-Policy",
        value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
      },
      ...(isHttpsOrigin
        ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]
        : []),
    ];

    return [
      {
        source: "/(.*)",
        headers: [
          ...securityHeaders,
          {
            key: "Content-Security-Policy",
            // Next's static App Router output still needs unsafe-inline for its
            // framework bootstrap/styles. unsafe-eval remains development-only.
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline'" +
                (process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""),
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data:",
              "font-src 'self'",
              "connect-src 'self'",
              "object-src 'none'",
              "base-uri 'none'",
              "frame-ancestors 'none'",
              "form-action 'self'",
            ].join("; "),
          },
        ],
      },
    ];
  },
};

export default nextConfig;
