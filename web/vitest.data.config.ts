import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["tests/data/**/*.test.ts"],
    env: { TZ: "UTC" },
    alias: {
      "server-only": path.resolve("./tests/stubs/server-only.ts"),
      "@": path.resolve("./src"),
      "@contracts": path.resolve("./src/contracts"),
    },
    testTimeout: 120_000,
  },
});
