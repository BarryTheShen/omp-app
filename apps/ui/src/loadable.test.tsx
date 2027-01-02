import { type ReactNode, Suspense } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { loadable } from "./loadable";

// The log's own way out reads the page, which a test run has none of.
vi.mock("./pageReload", () => ({ tellOfPart: vi.fn() }));

function Greeting({ name }: { readonly name: string }) {
  return <p>Hello, {name}</p>;
}

/** What a server draw shows: it cannot wait, so a component that suspends shows the fallback. */
function draw(Shown: (props: { readonly name: string }) => ReactNode): string {
  return renderToStaticMarkup(
    <Suspense fallback={<i>loading</i>}>
      <Shown name="omp" />
    </Suspense>,
  );
}

describe("loadable", () => {
  test("once its code is loaded, the first draw shows it, with no fallback first", async () => {
    const page = loadable("page", async () => Greeting);
    await page.preload();
    expect(draw(page.Component)).toBe("<p>Hello, omp</p>");
  });

  test("while its code loads it shows the fallback, and its code is loaded once however often it is asked", async () => {
    let loads = 0;
    const page = loadable("page", async () => {
      loads += 1;
      return Greeting;
    });
    expect(draw(page.Component)).toBe("<i>loading</i>");
    await Promise.all([page.preload(), page.preload()]);
    expect(draw(page.Component)).toBe("<p>Hello, omp</p>");
    expect(loads).toBe(1);
  });

  test("the draw after its code failed to load throws that and asks for nothing; a later one asks again", async () => {
    let loads = 0;
    const page = loadable<{ readonly name: string }>("page", async () => {
      loads += 1;
      throw new Error("no line");
    });
    expect(draw(page.Component)).toBe("<i>loading</i>");
    await expect(page.preload()).rejects.toThrow("No line.");
    expect(() => page.Component({ name: "omp" })).toThrow("Could not load page. No line.");
    // Each time it is wanted it is asked for twice (`parts.ts`).
    expect(loads).toBe(2);
    const later = performance.now() + 2_000;
    const now = vi.spyOn(performance, "now").mockReturnValue(later);
    expect(draw(page.Component)).toBe("<i>loading</i>");
    expect(loads).toBe(3);
    now.mockRestore();
  });
});
