import { describe, expect, it } from "vitest";
import { libScripts } from "./widgetLibs";

describe("widget libraries", () => {
  it("puts three.js into the frame as one whole script, and names what the app does not have", async () => {
    const html = await libScripts(["three", "plotly"]);
    // One script element: the library's text never closes it early.
    expect(html.match(/<script>/g)).toHaveLength(1);
    expect(html.match(/<\/script/g)).toHaveLength(1);
    expect(html).toContain("OrbitControls");
    expect(html).toContain("This app has no plotly for widgets (it has three)");
  });

  it("adds nothing for a widget that asks for no library", async () => {
    expect(await libScripts(undefined)).toBe("");
  });
});
