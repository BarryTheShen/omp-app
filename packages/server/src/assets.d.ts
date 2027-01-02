/** The script of the bar in a page of the person's own browser (`browser/bar-page.js`), as text: it runs there. */
declare module "*/bar-page.js" {
  const source: string;
  export default source;
}

/** A data file bundled with the server (`import path from "./x.bin" with { type: "file" }`): its path, for `Bun.file`. */
declare module "*.bin" {
  const path: string;
  export default path;
}
