import { expect, test } from "bun:test";
import "./fakeReactNative";
import { useAddress } from "../src/addressTyped";
import { Part } from "./threads/hooks";

test("a typed address stays until the page has moved, and when it could not", async () => {
  let url = "https://old.example/";
  const drawn = () => useAddress(url);
  const field = new Part(drawn);
  field.now.focus();
  field.now.type("new.example");
  await Bun.sleep(1);
  field.now.send();
  field.now.blur();
  await Bun.sleep(1);
  expect(field.now.text).toBe("new.example");
  url = "https://new.example/";
  field.becomes(drawn);
  expect(field.now.text).toBe(url);
  // Left without Go: the page's own address again.
  field.now.focus();
  field.now.type("half");
  field.now.blur();
  await Bun.sleep(1);
  expect(field.now.text).toBe(url);
  field.leaves();
});
