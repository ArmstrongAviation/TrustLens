import { defineConfig, defineProject } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts", "tests/ui/**/*.test.tsx"],
    env: {
      TZ: "UTC",
      // Stub server-only so imports don't throw outside Next's RSC context.
      // Real server-only enforcement is tested in integration tests that
      // run under Node with NEXT_RUNTIME=nodejs.
    },
    alias: {
      // Map "server-only" to a stub that does nothing in tests.
      "server-only": path.resolve("./tests/stubs/server-only.ts"),
      "@": path.resolve("./src"),
      "@contracts": path.resolve("./src/contracts"),
    },
    // Never make real network requests in unit/ui tests.
    mockReset: true,
  },
});
