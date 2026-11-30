import { z } from "zod";

/**
 * Where the server lists the pages it serves (#112): the iPhone app carries pages of its own and, when the server's
 * differ, downloads them (each file checked by its SHA-256) and opens those instead.
 */
export const APP_PAGES_PATH = "/app-pages.json";

/** One file of the UI's build, by its path under the build's root (`index.html`, `assets/index-….js`). */
export const AppPageFile = z.strictObject({
  path: z.string().min(1),
  size: z.number().int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type AppPageFile = z.infer<typeof AppPageFile>;

/** The build the server serves: its entry script names it (`/assets/index-….js`), and every file of it. */
export const AppPages = z.strictObject({
  build: z.string().min(1),
  files: z.array(AppPageFile),
});
export type AppPages = z.infer<typeof AppPages>;
