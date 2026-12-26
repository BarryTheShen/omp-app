/** What a tapped link may open outside the app (`outside`). */
import { expect, test } from "bun:test";
import { alerts, opened } from "./fakeReactNative";

const { openOutside } = await import("../src/outside");

test("a link opens a web page, a mail or a SiYuan block, and no other program", () => {
  const good = [
    "https://example.com/a",
    "http://127.0.0.1:8080/",
    "mailto:a@b.c",
    "siyuan://blocks/20261105162647-ghq0f0w",
  ];
  for (const href of [...good, " https://example.com/spaces "]) openOutside(href);
  expect(opened).toEqual([...good, "https://example.com/spaces"]);
  const bad = [
    "shortcuts://run-shortcut?name=Unlock",
    "tel:+100",
    "javascript:alert(1)",
    "about:blank",
    "file:///etc/hosts",
    "https:evil",
    "siyuan://plugins/x",
    "",
  ];
  for (const href of bad) openOutside(href);
  expect(opened).toHaveLength(5);
  expect(alerts).toHaveLength(bad.length);
});
