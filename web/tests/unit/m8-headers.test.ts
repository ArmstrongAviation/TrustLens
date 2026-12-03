import { describe, expect, it, beforeEach, afterEach } from "vitest";
import nextConfig from "../../next.config";

describe("M8 security headers", () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalOrigin = process.env.PUBLIC_ORIGIN;

  beforeEach(() => {
    process.env.NODE_ENV = "production";
    delete process.env.PUBLIC_ORIGIN;
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalOrigin === undefined) delete process.env.PUBLIC_ORIGIN;
    else process.env.PUBLIC_ORIGIN = originalOrigin;
  });

  it("emits production security headers without unsafe-eval", async () => {
    const groups = await nextConfig.headers?.();
    const headers = groups?.[0]?.headers ?? [];
    const csp = headers.find((header) => header.key === "Content-Security-Policy")?.value ?? "";
    const names = headers.map((header) => header.key);
    expect(csp).not.toContain("unsafe-eval");
    expect(names).toContain("Permissions-Policy");
    expect(names).toContain("X-Frame-Options");
    expect(names).toContain("Cross-Origin-Opener-Policy");
  });

  it("emits HSTS only for an explicitly configured HTTPS origin", async () => {
    process.env.PUBLIC_ORIGIN = "https://trustlens.example.test";
    const httpsHeaders = (await nextConfig.headers?.())?.[0]?.headers ?? [];
    expect(httpsHeaders.some((header) => header.key === "Strict-Transport-Security")).toBe(true);

    process.env.PUBLIC_ORIGIN = "http://127.0.0.1:3000";
    const localHeaders = (await nextConfig.headers?.())?.[0]?.headers ?? [];
    expect(localHeaders.some((header) => header.key === "Strict-Transport-Security")).toBe(false);
  });
});
