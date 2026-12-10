import { describe, expect, it } from "vitest";
import { themeVars, WIDGET_BASE, type WidgetTheme, widgetHead } from "./widgetLook";

const dark: WidgetTheme = {
  scheme: "dark",
  fg: "#d7dce4",
  muted: "#8b93a1",
  accent: "#5b8def",
  border: "#2c313a",
  raised: "#1c2027",
  inset: "#14171c",
};

describe("widgetLook", () => {
  it("draws the widget on the chat's background, in the app's light or dark, with no box of its own", () => {
    expect(WIDGET_BASE).toContain("html,body{background:transparent!important}");
    expect(themeVars(dark)).toContain("color-scheme:dark");
    expect(themeVars({ ...dark, scheme: "light" })).toContain("color-scheme:light");
  });

  it("gives the widget the theme's colours as variables its controls use", () => {
    expect(themeVars(dark)).toContain("--omp-accent:#5b8def");
    expect(WIDGET_BASE).toContain("accent-color:var(--omp-accent)");
  });

  it("never lets a theme value end the style block it sits in", () => {
    const head = widgetHead({ ...dark, fg: "red}</style><script>x()</script>" });
    expect(head).not.toContain("<script>x()");
    expect(head).toContain("--omp-fg:transparent");
  });
});
