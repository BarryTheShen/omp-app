// @vitest-environment jsdom
import { type ReactNode, useState } from "react";
import { expect, it } from "vitest";
import { testPage, typeInto } from "../testPage";
import { useLeftFirst } from "./leaveField";

it("a text typed in a sheet is saved as the sheet is closed with the cursor still in it", async () => {
  const saved: string[] = [];
  function Field(): ReactNode {
    const [text, setText] = useState("");
    return (
      <input
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => saved.push(text)}
      />
    );
  }
  const Sheet = ({ open }: { readonly open: boolean }): ReactNode =>
    useLeftFirst(open) && <Field />;
  const { page, now, draw } = await testPage(<Sheet open />);
  const field = page.querySelector("input");
  if (field === null) throw new Error("no field");
  await now(() => field.focus());
  await now(() => typeInto(field, "every day at nine"));
  await draw(<Sheet open={false} />);
  expect(saved).toEqual(["every day at nine"]);
  expect(page.querySelector("input")).toBeNull();
  await draw(<Sheet open />);
  expect(page.querySelector("input")).not.toBeNull();
});
