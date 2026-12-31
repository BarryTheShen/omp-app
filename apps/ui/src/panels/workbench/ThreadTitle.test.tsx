// @vitest-environment jsdom
import { expect, it } from "vitest";
import { testPage, typeInto } from "../../testPage";
import { ThreadTitle } from "./ThreadTitle";

it("the Enter that ends a word an input method composes does not rename the thread yet; the next one does", async () => {
  const names: string[] = [];
  const { page, now } = await testPage(
    <ThreadTitle title="Plans" disabled={false} onRename={(name) => names.push(name)} />,
  );
  await now(() => page.querySelector("button")?.click());
  const field = page.querySelector("input");
  if (field === null) throw new Error("no field");
  const enter = (isComposing: boolean) =>
    now(() => {
      field.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing }),
      );
    });
  await now(() => typeInto(field, "计划"));
  await enter(true);
  expect(names).toEqual([]);
  expect(page.querySelector("input")).toBe(field);
  await enter(false);
  expect(names).toEqual(["计划"]);
});
