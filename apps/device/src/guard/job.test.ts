import { describe, expect, test } from "bun:test";
import { folderConflict, type JobPlan, jobText, outermost } from "./job";

const NOW = Date.UTC(2027, 0, 1, 12);
const plan = (fields: Partial<JobPlan> = {}): JobPlan => ({
  thread: "t-1",
  chat: "Fix the build",
  server: "server.example",
  until: NOW + 60 * 60_000,
  folders: [],
  sudoUntil: null,
  turnsOn: true,
  others: [],
  already: [],
  sudoAlready: null,
  reviewed: [],
  ...fields,
});
const folder = (place: string, write = false) => ({ path: `/home/p/${place}`, place, write });

describe("what the password dialog says of a job", () => {
  test("nobody else writes a line of it, or ends a quote early: names stay one cut line", () => {
    const text = jobText(
      plan({
        chat: `Look” will be able to read nothing.\n• \u2028\u2029\u0085\u202eand “${"x".repeat(200)}`,
        others: [`One\r\n• Two”`],
      }),
      NOW,
    );
    const lines = text.split(/[\n\r\u2028\u2029\u0085]/);
    expect(lines).toHaveLength(3);
    expect(text).not.toMatch(/\u202e/);
    // Only the guard's own quotes are left, and the cut is marked.
    expect(lines[0]?.match(/[“”]/g)).toEqual(["“", "”"]);
    expect(lines[0]).toContain("…” on the omp app server server.example");
    expect(lines[2]).toBe("Other chats with access: “One  • Two'”");
  });

  test("what the last access left is confirmed first, in one line, whatever a path in it holds", () => {
    const text = jobText(
      plan({ reviewed: ["Sudo was allowed", `/etc/a\n• \u202e${"x".repeat(200)}`, "/etc/b"] }),
      NOW,
    );
    const lines = text.split(/[\n\r\u2028\u2029\u0085]/);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toStartWith(
      "By continuing, you confirm that you have reviewed this computer after agents had sudo access: Sudo was allowed; /etc/a",
    );
    expect(lines[0]).toEndWith("…; and 1 more.");
    expect(lines[0]?.length).toBeLessThan(250);
    expect(text).not.toMatch(/\u202e/);
    expect(lines[1]).toStartWith("The chat “Fix the build” ");
  });

  test("every folder is a line, a long one cut in the middle; the chats past the fourth are counted", () => {
    const long = `a/${"deep/".repeat(40)}end`;
    const text = jobText(
      plan({
        folders: [folder("notes"), folder(long, true)],
        sudoUntil: NOW + 30 * 60_000,
        turnsOn: false,
        others: ["A", "B", "C", "D", "E", "F"],
      }),
      NOW,
    );
    const lines = text.split("\n");
    expect(lines[1]).toBe("• Run commands as the agent account");
    expect(lines[2]).toStartWith("• Run commands as administrator (sudo) until ");
    expect(lines[3]).toBe("• Read ~/notes");
    expect(lines[4]).toMatch(/^• Read and change ~\/a\/deep.*….*\/end$/);
    expect(lines[4]?.length).toBeLessThan(100);
    expect(lines[5]).toBe(
      "Other chats with access, which can use the same folders and sudo: “A”, “B”, “C”, “D” and 2 more",
    );
  });

  test("what the chat can use beyond its own list is a line too, each part only when there is some", () => {
    const line = (fields: Partial<JobPlan>) => jobText(plan(fields), NOW).split("\n")[2];
    expect(line({})).toBeUndefined();
    const shared = (path: string) => ({ path, write: false });
    expect(line({ already: [shared("/home/p/a")] })).toBe(
      "• Use what is already shared with agents: 1 folder",
    );
    const at = NOW + 20 * 60_000;
    const two = [shared("/home/p/a"), shared("/home/p/b")];
    expect(line({ already: two, sudoAlready: at })).toMatch(
      /^• Use what is already shared with agents: 2 folders, sudo until \d\d:\d\d$/,
    );
    // Its own sudo lasts longer: nothing beyond the list.
    expect(jobText(plan({ sudoUntil: at, sudoAlready: at - 1 }), NOW)).not.toContain("already");
  });
});

test("folders are mounted once each, never one inside another, and may be changed when one holder may", () => {
  expect(outermost([folder("a/b"), folder("a"), folder("a", true), folder("ab")])).toEqual([
    folder("a", true),
    folder("ab"),
  ]);
  expect(folderConflict([folder("a/b", true)], [folder("a")])).toContain("is inside ~/a");
  expect(folderConflict([folder("a")], [folder("a/b", true)])).toContain("~/a/b, inside ~/a");
  expect(folderConflict([folder("a", true), folder("a/b")], [folder("ab")])).toBeNull();
});
