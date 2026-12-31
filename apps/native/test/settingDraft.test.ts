import { expect, test } from "bun:test";
import "./fakeReactNative";
import { useDraft } from "../../ui/src/settings/useDraft";
import { Part } from "./threads/hooks";

test("what is typed in a setting's field stands through another device's change and a refused save, until it is saved", async () => {
  let inForce = "one";
  let answer = Promise.withResolvers<boolean>();
  const drawn = () => useDraft(inForce, () => answer.promise);
  const field = new Part(drawn);
  const becomes = (value: string): void => {
    inForce = value;
    field.becomes(drawn);
  };
  field.now.type("one, two");
  await Bun.sleep(1);
  becomes("another device's");
  expect(field.now.draft).toBe("one, two");

  // The write shows its value as the one in force, and takes it back as it is refused.
  field.now.save("one, two", { secret: false, value: "one, two" });
  becomes("one, two");
  becomes("another device's");
  answer.resolve(false);
  await Bun.sleep(1);
  expect(field.now.draft).toBe("one, two");

  answer = Promise.withResolvers();
  field.now.save("one, two", { secret: false, value: "one, two" });
  answer.resolve(true);
  await Bun.sleep(1);
  becomes("changed since");
  expect(field.now.draft).toBe("changed since");
  field.leaves();
});
