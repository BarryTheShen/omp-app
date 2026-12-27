import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompress } from "node:zlib";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * The packages the page loads at its start, kept in a chunk of their own (`vendor`): its name changes only when one of
 * them is updated, so a browser keeps it across the app's releases, and an update downloads the app's own code alone
 * (~360 KB compressed instead of ~800 KB, ~35 s on a cross-border link). Only these: a plain `node_modules` group also
 * pulls in what loads later (mermaid, pdf.js, three.js), 1.7 MB at the start. A package added to the start and not
 * listed here stays in the app's own chunk: correct, only not kept across releases. The Markdown reader, a package of
 * the app's own that changes as seldom, is in it too.
 */
const START_PACKAGES = [
  "@base-ui/react",
  "@base-ui/utils",
  "@floating-ui/core",
  "@floating-ui/dom",
  "@floating-ui/react-dom",
  "@floating-ui/utils",
  "@radix-ui/[^/]+",
  "@tanstack/react-virtual",
  "@tanstack/virtual-core",
  "aria-hidden",
  "class-variance-authority",
  "clsx",
  "cmdk",
  "cn",
  "driver.js",
  "get-nonce",
  "highlight.js",
  "idb-keyval",
  "katex",
  "lucide-react",
  "react",
  "react-dom",
  "react-hotkeys-hook",
  "react-remove-scroll",
  "react-remove-scroll-bar",
  "react-style-singleton",
  "scheduler",
  "tslib",
  "use-callback-ref",
  "use-sidecar",
  "use-sync-external-store",
  "zod",
];
const START_VENDOR = new RegExp(
  `[\\\\/](?:node_modules[\\\\/](?:${START_PACKAGES.map((name) => name.replace(/\./g, "\\.")).join("|")})|packages[\\\\/]markdown)[\\\\/]`,
);

/**
 * Puts each script and style beside itself as brotli (`<name>.br`), at its smallest: the server sends that one to a browser
 * that takes it (`server.ts`). A first load is 635 KB so, 779 gzipped; squeezed that far while a page waits, on a busy
 * machine it took seconds.
 */
const asBrotli: Plugin = {
  name: "as-brotli",
  apply: "build",
  async writeBundle({ dir }, bundle) {
    const squeeze = promisify(brotliCompress);
    const files = Object.keys(bundle).filter((name) => /\.(?:js|css)$/.test(name));
    await Promise.all(
      files.map(async (name) => {
        const file = join(dir ?? "dist", name);
        await writeFile(`${file}.br`, await squeeze(await readFile(file)));
      }),
    );
  },
};

/**
 * Puts the app's styles behind index.html's "Loading the app…", right before what they style: a page shows nothing of what
 * comes after a stylesheet until it is here, and Vite writes them into the head, before everything.
 */
const stylesAfterBoot: Plugin = {
  name: "styles-after-boot",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler: (html) => {
      const styles = html.match(/[ \t]*<link rel="stylesheet"[^>]*>\n?/g) ?? [];
      const rest = styles.reduce((page, style) => page.replace(style, ""), html);
      const root = '<div id="root">';
      if (styles.length === 0 || !rest.includes(root))
        throw new Error("index.html has no styles to move, or no #root to put them before.");
      return rest.replace(
        root,
        `${styles.map((style) => style.trim()).join("\n    ")}\n    ${root}`,
      );
    },
  },
};

// Served at the root of the app's server.
export default defineConfig({
  base: "/",
  plugins: [react(), tailwindcss(), stylesAfterBoot, asBrotli],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: { groups: [{ name: "vendor", test: START_VENDOR }] },
      },
    },
  },
});
