import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: {
      NODE_ENV: "test",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://routesphere:routesphere@localhost:5432/routesphere_test",
      OPTIMIZER_URL: "http://127.0.0.1:9", // unreachable on purpose: exercises fallbacks; success paths mock fetch
      DELAY_JOB_INTERVAL_MS: "0",
    },
    fileParallelism: false,
    globalSetup: ["./tests/globalSetup.ts"],
    testTimeout: 20000,
  },
});
