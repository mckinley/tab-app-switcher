import { defineConfig } from "vitest/config"

export default defineConfig({
  // tsconfig.json leaves the tests out, so its "jsx" setting doesn't reach them
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    globals: true,
    environment: "jsdom",
  },
})
