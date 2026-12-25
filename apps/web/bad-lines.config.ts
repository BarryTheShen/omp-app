import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/**
 * Every feature of the app on bad lines, with a limit for each (`bad-lines/`): run before every release, by the workflow
 * `browser` for each line apart, or here (`OMP_APP_REAL_OMP=1 bunx playwright test -c bad-lines.config.ts`, about half an
 * hour). Its numbers go to `test-results/bad-lines.md` and `.json`.
 */
export default defineConfig({
  ...base,
  testDir: "./bad-lines",
  retries: 0,
  timeout: 900_000,
  reporter: [["list"], ["./bad-lines/table.ts"]],
  use: {
    ...base.use,
    trace: "off",
    viewport: { width: 1600, height: 1000 },
    // The page's address is the server's own (it takes no other), and the way to it goes through the line.
    launchOptions: { args: ["--host-resolver-rules=MAP localhost 127.0.0.2"] },
  },
});
