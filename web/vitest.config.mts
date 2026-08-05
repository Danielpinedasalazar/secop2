import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

/**
 * Node environment, not jsdom.
 *
 * The only thing under test here is `lib/`: pure functions over numbers and
 * dates, plus the API client's URL building. None of it touches the DOM, and a
 * jsdom environment would add a dependency and a second definition of `Intl`
 * for nothing.
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["lib/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL(".", import.meta.url)),
    },
  },
});
