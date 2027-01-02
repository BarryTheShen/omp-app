import { expect, test } from "bun:test";
import { chosenTheme, nativeColor, nativeTheme, themeTokens, themeTokensIn } from "../src/themeCss";

// As the server's stylesheet has them: minified, each theme a block (lightningcss's output).
const CSS =
  ":root{--x:1}[data-theme=tern-dark]{--lightningcss-light: ;color-scheme:dark;--t1:#ededed;--t3:#8a8a92;--l3:#ffffff26;--accent:#5a8cff;--bad-ink:#ff7377;--warn-ink:#f5a524;--page:#08080a;--panel:#0f0f12;--card:#161619}" +
  "[data-theme=tern-light]{color-scheme:light;--t1:#1b1c20;--t3:#6a6c74;--l3:rgb(27 28 32/14%);--accent:#3d6fff;--bad-ink:#b02a32;--warn-ink:#7f5300;--page:#efefec;--panel:#fbfbfa;--card:#fff}" +
  "[data-theme=nord-dark]{color-scheme:dark;--t1:#eceff4;--t3:#9aa3b5;--l3:#eceff426;--accent:#fdba74;--bad-ink:#e98a93;--warn-ink:#ebcb8b;--page:#242933;--panel:#2e3440;--card:#3b4252}";

test("the look's theme block becomes the phone's colours, light or dark as the block says", () => {
  expect(nativeTheme(themeTokensIn(CSS, "tern-dark"))).toEqual({
    mode: "dark",
    colors: {
      background: "#0f0f12",
      surface: "#161619",
      border: "#ffffff26",
      text: "#ededed",
      muted: "#8a8a92",
      accent: "#5a8cff",
      onAccent: "#ffffff",
      danger: "#ff7377",
      warning: "#f5a524",
    },
    // For the app's web views, by the names their stylesheets read; a token the theme lacks falls to the next it has.
    web: {
      "--fg": "#ededed",
      "--fg-muted": "#8a8a92",
      "--fg-faint": "#8a8a92",
      "--accent": "#5a8cff",
      "--warn": "#f5a524",
      "--err": "#ff7377",
      "--bad-ink": "#ff7377",
      "--border": "#ffffff26",
      "--bg-raised": "#161619",
      "--panel": "#0f0f12",
      // The web app's own names too, for code that reads them (the chart under a table).
      "--t1": "#ededed",
      "--t2": "#8a8a92",
      "--t3": "#8a8a92",
      "--l2": "#ffffff26",
      "--l3": "#ffffff26",
    },
  });
  const light = nativeTheme(themeTokensIn(CSS, "tern-light"));
  expect(light?.mode).toBe("light");
  // The CSS 4 `rgb(r g b / a)` a line colour is written in, as React Native draws it.
  expect(light?.colors.border).toBe("rgba(27, 28, 32, 0.14)");
  // A light accent takes the theme's darkest words, as white would not read on it.
  expect(nativeTheme(themeTokensIn(CSS, "nord-dark"))?.colors.onAccent).toBe("#242933");
});

test("a theme the sheet does not have, or one missing a colour, gives nothing rather than a broken look", () => {
  expect(themeTokensIn(CSS, "tern")).toBeNull();
  expect(nativeTheme(themeTokensIn("[data-theme=x]{--t1:#fff}", "x"))).toBeNull();
  expect(nativeColor("oklch(0.7 0.1 80)")).toBeNull();
});

test("the look picks the light or dark theme by its mode, the system's when it follows the system", () => {
  const look = { themeMode: "system", themeLight: "tern-light", themeDark: "nord-dark" } as const;
  expect(chosenTheme(look, "dark")).toBe("nord-dark");
  expect(chosenTheme(look, "light")).toBe("tern-light");
  expect(chosenTheme({ ...look, themeMode: "light" }, "dark")).toBe("tern-light");
  // The app's own default: dark, Tern's.
  expect(chosenTheme({}, "light")).toBe("tern-dark");
});

test("a theme is found in whichever of the server page's stylesheets has it", async () => {
  const link = (name: string) => `<link rel="stylesheet" crossorigin href="/assets/${name}.css">`;
  const served: Record<string, string> = {
    "/": `<html>${link("vendor-jz486M-p")}${link("index-WOtydMcH")}</html>`,
    "/assets/vendor-jz486M-p.css": ".xterm{color:red}",
    "/assets/index-WOtydMcH.css": CSS,
  };
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request) => new Response(served[new URL(request.url).pathname] ?? ""),
  });
  try {
    const origin = `http://127.0.0.1:${server.port}`;
    expect(await themeTokens(origin, "nord-dark")).toEqual(themeTokensIn(CSS, "nord-dark"));
    expect(await themeTokens(origin, "no-such-theme")).toBeNull();
    served["/"] = "<html></html>";
    await expect(themeTokens(origin, "nord-dark")).rejects.toThrow("contains no style sheet");
  } finally {
    await server.stop(true);
  }
});
