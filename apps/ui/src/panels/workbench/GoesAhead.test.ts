import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { ThreadNamesContext } from "../../vendor/collab-web/components/transcript/threadNames";
import { GoesAhead } from "./GoesAhead";

test("what a question goes ahead with names the threads it says by their ids", () => {
  const names = new Map([["my481k0111rsyn", "The disk is almost full"]]);
  const clock = {
    at: Date.now() + 3_600_000,
    pick: "After my481k0111rsyn",
    undo: "Close my481k0111rsyn",
  };
  const said = renderToStaticMarkup(
    createElement(
      ThreadNamesContext,
      { value: names },
      createElement(GoesAhead, { clock, onWait: () => {} }),
    ),
  );
  expect(said).toContain("Goes ahead with “After The disk is almost full”");
  expect(said).toContain("To take it back: Close The disk is almost full");
});
