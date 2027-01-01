import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    // The unit tests cover stores, rows and themes, none of which needs a DOM.
    environment: "node",
    // Vitest hands every stylesheet over empty; the contrast test reads the theme file's text.
    css: { include: [/themes\.css/] },
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // A test that loads the app's modules anew takes seconds on a busy computer.
    testTimeout: 30_000,
  },
});
