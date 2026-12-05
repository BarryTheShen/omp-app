import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { PALETTES } from "../../ui/src/theme/palettes";
import * as webStyle from "../../ui/src/theme/style";
import * as web from "../../ui/src/theme/theme";
import { THEMES } from "../../ui/src/theme/themes";
import * as qt from "../qml/look.mjs";

// The web's theme.ts and style.ts run here as they do in a browser that keeps no look of its own: its storage, the
// system's scheme and the page's root are stand-ins, there only while they run (the other test files share these
// globals), and the theme and style they show are what they write on the root.
const kept = new Map<string, string>();
let systemLight = false;
const root = { dataset: {} as Record<string, string>, classList: { toggle: () => undefined } };
const browser = {
  localStorage: {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  },
  window: { matchMedia: () => ({ matches: systemLight, addEventListener: () => undefined }) },
  document: { documentElement: root },
};
const themes = Object.fromEntries(THEMES.map((theme) => [theme.id, { mode: theme.mode }]));

type Look = {
  themeMode?: "system" | "light" | "dark";
  themeLight?: string;
  themeDark?: string;
  style?: string;
};

/** Runs `act` on a fresh device: nothing kept, nothing on the root. */
function inBrowser(act: () => void): void {
  kept.clear();
  root.dataset = {};
  const before = Object.fromEntries(
    Object.keys(browser).map((name) => [name, Reflect.get(globalThis, name)]),
  );
  Object.assign(globalThis, browser);
  try {
    act();
  } finally {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) Reflect.deleteProperty(globalThis, name);
      else Reflect.set(globalThis, name, value);
    }
  }
}

/** The theme the web shows for `look` on a device that kept nothing, as `look/sync.ts` hands it over. */
function webShows(look: Look, light: boolean): string {
  systemLight = light;
  inBrowser(() =>
    web.writeThemeLook({
      ...(look.themeMode === undefined ? {} : { mode: look.themeMode }),
      ...(look.themeLight === undefined ? {} : { light: look.themeLight }),
      ...(look.themeDark === undefined ? {} : { dark: look.themeDark }),
    }),
  );
  return root.dataset.theme as string;
}

/** The style the web draws for `look` there (`look/sync.ts`: `setStyle(look.style ?? "tern", true)`). */
function webStyleOf(look: Look): string {
  inBrowser(() => webStyle.setStyle(look.style ?? "tern", true));
  return root.dataset.style ?? "tern";
}

// The styles Theme.qml draws, by id: the keys of its `styles` table.
const qtStyles = Object.fromEntries(
  [
    ...readFileSync(new URL("../qml/Theme.qml", import.meta.url), "utf8").matchAll(
      /^\s+(\w+): \{ text:/gm,
    ),
  ].map((match) => [match[1], {}]),
);

const light = THEMES.filter((theme) => theme.mode === "light").map((theme) => theme.id);
const dark = THEMES.filter((theme) => theme.mode === "dark").map((theme) => theme.id);

const looks: Look[] = [
  {},
  { themeMode: "light" },
  { themeMode: "dark" },
  { themeMode: "system" },
  { themeMode: "light", themeLight: light[1], themeDark: dark[1] },
  { themeMode: "dark", themeLight: light[1], themeDark: dark[2] },
  { themeMode: "system", themeLight: light[2], themeDark: dark[1] },
  { themeDark: dark[3] },
  // A theme of the other mode, and one this build lacks: each mode keeps its default.
  { themeMode: "light", themeLight: dark[1] },
  { themeMode: "dark", themeDark: light[1] },
  { themeMode: "system", themeLight: "no-such-theme", themeDark: "no-such-theme" },
];

describe("the shared look as the theme and style shown, held to the web's theme.ts and style.ts", () => {
  test("there are themes of both modes to try", () => {
    expect(light.length).toBeGreaterThan(2);
    expect(dark.length).toBeGreaterThan(3);
  });

  for (const look of looks) {
    for (const scheme of [false, true]) {
      test(`${JSON.stringify(look)} with the system ${scheme ? "light" : "dark"}`, () => {
        expect(qt.themeOf(look, scheme, themes)).toBe(webShows(look, scheme));
      });
    }
  }

  test("the session's JSON: a look, or the defaults for none or a broken one", () => {
    expect(qt.readLook('{"themeMode":"light","style":"paper"}')).toEqual({
      themeMode: "light",
      style: "paper",
    });
    expect(qt.readLook("")).toEqual({});
    expect(qt.readLook("null")).toEqual({});
    expect(qt.readLook("[1]")).toEqual({});
    expect(qt.readLook("{")).toEqual({});
  });

  test("the app draws every style the web has, and no other", () => {
    expect(Object.keys(qtStyles).sort()).toEqual(webStyle.STYLES.map((style) => style.id).sort());
  });

  for (const style of [undefined, ...webStyle.STYLES.map((one) => one.id), "no-such-style"]) {
    test(`style ${style ?? "left out"}`, () => {
      const look = style === undefined ? {} : { style };
      expect(qt.styleOf(look, qtStyles)).toBe(webStyleOf(look));
    });
  }
});

describe("the look's gallery, styles and a pick", () => {
  test("the gallery lists the web's themes in its order, and the styles its cards", () => {
    // theme.ts' THEMES: Tern's two, then the palettes.
    expect(qt.GALLERY).toEqual([
      "tern-dark",
      "tern-light",
      ...PALETTES.map((palette) => palette.id),
    ]);
    expect(qt.STYLE_CARDS).toEqual(
      webStyle.STYLES.map(({ id, name, words }) => ({ id, name, words })),
    );
  });

  test("a pick keeps the theme for its mode, and shows it at once unless the look follows the system", () => {
    expect(qt.pickedLook({ themeMode: "dark", themeDark: "tern-dark" }, "nord", "dark")).toEqual({
      themeMode: "dark",
      themeDark: "nord",
    });
    expect(qt.pickedLook({ themeMode: "dark" }, "github-light", "light")).toEqual({
      themeMode: "light",
      themeLight: "github-light",
    });
    expect(qt.pickedLook({}, "github-light", "light")).toEqual({
      themeMode: "light",
      themeLight: "github-light",
    });
    expect(qt.pickedLook({ themeMode: "system", style: "paper" }, "dracula", "dark")).toEqual({
      themeMode: "system",
      style: "paper",
      themeDark: "dracula",
    });
  });
});

describe("closeAfterOf", () => {
  test("reads the look's idle close as the web writes it, and leaves this computer's choice when the look has none", () => {
    expect(qt.closeAfterOf({ closeAfter: "never" })).toBe(0);
    expect(qt.closeAfterOf({ closeAfter: 24 })).toBe(24);
    expect(qt.closeAfterOf({})).toBeNull();
    expect(qt.closeAfterOf({ closeAfter: 5 })).toBeNull();
  });
});
