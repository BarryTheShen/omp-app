// @vitest-environment jsdom
import { useState } from "react";
import { expect, test } from "vitest";
import { testPage } from "../testPage";
import { NEW_ONE, useFormsPlace } from "./formsPlace";

const went: string[] = [];
const backTo = (place: HTMLElement): void => {
  went.push(place.textContent ?? "");
};
let show!: (form: string | null, rules?: readonly string[]) => void;

/** A list of rules with a form in place of the one it edits, or of the button for a new one. */
function Rules() {
  const [{ form, rules }, set] = useState<{
    readonly form: string | null;
    readonly rules: readonly string[];
  }>({ form: null, rules: ["day", "night"] });
  show = (form, rules) => set((was) => ({ form, rules: rules ?? was.rules }));
  const place = useFormsPlace(form, backTo);
  return (
    <ul>
      {rules.map((rule) =>
        rule === form ? (
          <li key={rule}>form</li>
        ) : (
          <li key={rule} ref={place(rule)}>
            {rule}
          </li>
        ),
      )}
      {form === null && (
        <li key="button" ref={place(NEW_ONE)}>
          New rule
        </li>
      )}
    </ul>
  );
}

test("a form that closes takes the reader back to the row it edited, or to the button of a new one", async () => {
  const { now } = await testPage(<Rules />);
  await now(() => show("night"));
  expect(went).toEqual([]);
  await now(() => show(null));
  expect(went).toEqual(["night"]);
  // A new one is not in the list yet as its form closes: it comes where the button stands.
  await now(() => show("week"));
  await now(() => show(null));
  await now(() => show(null, ["day", "night", "week"]));
  expect(went).toEqual(["night", "New rule"]);
  // Another form opened in its place: the reader is there.
  await now(() => show("day"));
  await now(() => show("week"));
  expect(went).toEqual(["night", "New rule"]);
});
