import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bellName, DOT, inboxRows, SAID } from "../qml/inbox.mjs";

/** A web file's `const NAME: Record<…> = { key: "value", … };` as an object. */
function webRecord(file: string, name: string): Record<string, string> {
  const source = readFileSync(join(import.meta.dir, "../../ui/src", file), "utf8");
  const body = source.match(new RegExp(`const ${name}[^=]*= \\{([^}]*)\\}`))?.[1] ?? "";
  return Object.fromEntries(
    [...body.matchAll(/(\w+): "([^"]*)"/g)].map((match) => [match[1], match[2]]),
  );
}

describe("the inbox's words", () => {
  test("each state is said as the web's bell says it", () => {
    expect(SAID).toEqual(webRecord("inbox/inbox.ts", "INBOX_SAID"));
  });

  test("each dot has the web's colour", () => {
    const colours = Object.fromEntries(
      Object.entries(webRecord("inbox/InboxButton.tsx", "DOT")).map(([state, cls]) => [
        state,
        cls.replace(/^bg-/, ""),
      ]),
    );
    expect(DOT).toEqual(colours);
  });

  test("the rows read from the session, none when empty or broken", () => {
    expect(inboxRows("")).toEqual([]);
    expect(inboxRows("{")).toEqual([]);
    expect(inboxRows('{"a":1}')).toEqual([]);
    expect(inboxRows('[{"threadId":"a","state":"done"}]')).toEqual([
      { threadId: "a", state: "done" },
    ]);
    expect([bellName(0), bellName(3)]).toEqual(["Inbox", "Inbox: 3"]);
  });
});
