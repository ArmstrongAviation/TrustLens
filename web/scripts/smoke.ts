#!/usr/bin/env tsx
/** Smoke test for a production `next start` process. */

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

const PROJECT_ROOT = process.cwd();
const port = Number.parseInt(process.env.SMOKE_PORT || "3100", 10);
const base = process.env.SMOKE_ORIGIN || `http://127.0.0.1:${port}`;
const deadlineMs = 20_000;

function fail(message: string): never {
  console.error(`smoke failed: ${message}`);
  process.exitCode = 1;
  throw new Error(message);
}

async function request(pathname: string, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  try {
    return await fetch(new URL(pathname, base), { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function waitUntilReady(child: ChildProcess): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < deadlineMs) {
    if (child.exitCode !== null) fail(`next start exited before readiness (status ${child.exitCode})`);
    try {
      const response = await request("/");
      if (response.status === 200) return;
    } catch {
      // The server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  fail(`server did not become ready at ${base}`);
}

function startServer(): ChildProcess {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const child = spawn(npm, ["start", "--", "-p", String(port)], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, NODE_ENV: "production" },
    stdio: ["ignore", "pipe", "pipe"],
    shell: process.platform === "win32",
  });
  child.stdout?.on("data", (chunk: Buffer) => process.stdout.write(chunk));
  child.stderr?.on("data", (chunk: Buffer) => process.stderr.write(chunk));
  return child;
}

async function main(): Promise<void> {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) fail("SMOKE_PORT must be 1024-65535");
  const child = startServer();
  try {
    await waitUntilReady(child);

    for (const pathname of ["/", "/privacy"]) {
      const response = await request(pathname);
      const body = await response.text();
      if (response.status !== 200) fail(`${pathname} returned ${response.status}`);
      if (!body.includes("This website was developed with assistance from Codex and Claude.")) fail(`${pathname} is missing the required footer`);
      if (!body.includes("This tool provides evidence-oriented research assistance, not legal advice.")) {
        fail(`${pathname} is missing the legal-assistance notice`);
      }
      for (const header of ["content-security-policy", "x-content-type-options", "x-frame-options"]) {
        if (!response.headers.get(header)) fail(`${pathname} is missing ${header}`);
      }
    }

    const health = await request("/api/health");
    const healthText = await health.text();
    if (health.status !== 200) fail(`/api/health returned ${health.status}`);
    if (/(?:["']DATA_ROOT["']|\.env\.local|(?:[A-Za-z]:\\|\/home\/|\/Users\/))/i.test(healthText)) {
      fail("health response exposes a machine path or secret configuration name");
    }

    const notFound = await request("/__trustlens_smoke_missing__");
    const notFoundBody = await notFound.text();
    if (notFound.status !== 404) fail(`missing route returned ${notFound.status}, expected 404`);
    if (!notFoundBody.includes("This website was developed with assistance from Codex and Claude.")) {
      fail("404 page is missing the required footer");
    }

    const options = await request("/api/health", { method: "OPTIONS" });
    if (![200, 204].includes(options.status)) fail(`OPTIONS /api/health returned ${options.status}`);

    const crossOrigin = await request("/api/claim-review", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.invalid" },
      body: JSON.stringify({}),
    });
    if (crossOrigin.status >= 200 && crossOrigin.status < 300) {
      fail("cross-origin POST unexpectedly succeeded");
    }
    if (crossOrigin.headers.get("access-control-allow-origin")) {
      fail("cross-origin response exposes an allow-origin header");
    }
    console.log("✓ pages, footer, security headers, health, 404, OPTIONS, and cross-origin checks");
  } finally {
    if (child.exitCode === null) {
      if (process.platform === "win32" && child.pid) {
        // npm.cmd starts a cmd/Next child tree; terminate the complete tree.
        spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
          stdio: "ignore",
          shell: false,
        });
      } else {
        child.kill("SIGTERM");
      }
      child.unref();
    }
  }
}

void main();
