// Every control the app shows has the app's own look: Qt's own style draws a menu white and a tick box as a white
// square, whatever the theme (a thread's Kind menu did, Dec 22). A control used bare here is one of the app's
// (`AppMenu`, `AppCheck`, `AppSelect`, `AppField`, …), or draws the parts named for it itself.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DIR = join(import.meta.dir, "../qml");
/** The parts a control has to draw itself. */
const DRAWS: Readonly<Record<string, readonly string[]>> = {
  Button: ["background"],
  CheckBox: ["indicator"],
  ComboBox: ["background", "contentItem"],
  Dialog: ["background"],
  ItemDelegate: ["background"],
  Menu: ["background"],
  MenuItem: ["background"],
  MenuSeparator: ["contentItem"],
  Popup: ["background"],
  ProgressBar: ["background"],
  RadioButton: ["indicator"],
  RoundButton: ["background"],
  ScrollBar: ["contentItem"],
  Slider: ["background", "handle"],
  SpinBox: ["background"],
  Switch: ["indicator"],
  TextArea: ["background"],
  TextField: ["background"],
  ToolButton: ["background"],
};

/** What stands in a block itself, without the blocks inside it. */
function own(text: string, from: number): string {
  let depth = 1;
  let found = "";
  for (let at = from; at < text.length && depth > 0; at += 1) {
    const char = text[at] as string;
    if (char === "{") depth += 1;
    else if (char === "}") depth -= 1;
    else if (depth === 1) found += char;
  }
  return found;
}

test("no control is left with Qt's own look", () => {
  const bare: string[] = [];
  let seen = 0;
  for (const file of readdirSync(DIR).filter((name) => name.endsWith(".qml"))) {
    const text = readFileSync(join(DIR, file), "utf8");
    for (const match of text.matchAll(
      new RegExp(`(^|[^\\w.])(${Object.keys(DRAWS).join("|")}) \\{`, "gm"),
    )) {
      seen += 1;
      const inside = own(text, match.index + match[0].length);
      const lacks = (DRAWS[match[2] as string] as string[]).filter(
        (part) => !new RegExp(`(^|[\\s;])${part}\\s*:`).test(inside),
      );
      const line = text.slice(0, match.index + 1).split("\n").length;
      if (lacks.length > 0) bare.push(`${file}:${line} ${match[2]} without ${lacks.join(", ")}`);
    }
  }
  expect(bare).toEqual([]);
  expect(seen).toBeGreaterThan(50);
});
