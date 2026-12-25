/** The corners the phone's web views draw with are the web app's own, style by style. */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import "./fakeReactNative";
import { STYLES } from "../../ui/src/theme/style";

const STYLESHEETS = join(import.meta.dir, "../../ui/src/styles");
const read = (name: string) => readFileSync(join(STYLESHEETS, name), "utf8");

/** `--r-chip`, `--r-ctl` and `--r-card` in the block that begins with `selector`. */
function cornersIn(css: string, selector: string): number[] {
  const from = css.indexOf(selector);
  const block = css.slice(from, css.indexOf("}", from));
  return ["--r-chip", "--r-ctl", "--r-card"].map((name) =>
    Number(new RegExp(`${name}: (\\d+)px`).exec(block)?.[1]),
  );
}

test("every style's corners are the web app's", async () => {
  const { CORNERS, webLookOf } = await import("../src/styleLook");
  const looks = read("looks.css");
  for (const { id } of STYLES) {
    const web =
      id === "tern"
        ? cornersIn(read("themes.css"), ":root")
        : cornersIn(looks, `:root[data-style="${id}"] {`);
    const corners: readonly number[] = CORNERS[id as keyof typeof CORNERS];
    expect({ id, corners }).toEqual({ id, corners: web });
    expect(webLookOf(id)["--radius"]).toBe(`${web[1]}px`);
  }
});
