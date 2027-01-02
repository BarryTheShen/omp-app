import { expect, test } from "bun:test";
import { isUnlocked, type Loginctl } from "./session";

/** logind's answers for one person's session, with what differs from a desktop in use. */
function says(
  differs: Record<string, string> = {},
  display = "Display=3\n",
): { ask: Loginctl; asked: string[] } {
  const asked: string[] = [];
  const session = {
    User: "1000",
    Type: "wayland",
    Remote: "no",
    Seat: "seat0",
    State: "active",
    LockedHint: "no",
    ...differs,
  };
  return {
    asked,
    ask: async (args) => {
      asked.push(args.slice(0, 2).join(" "));
      return args[0] === "show-user"
        ? display
        : `${Object.entries(session)
            .map(([name, value]) => `${name}=${value}`)
            .join("\n")}\n`;
    },
  };
}

test("a desktop in front with no lock screen is unlocked; everything else, and no answer, counts as locked", async () => {
  const open = says();
  expect(await isUnlocked(1000, open.ask)).toBe(true);
  expect(open.asked).toEqual(["show-user 1000", "show-session 3"]);
  expect(await isUnlocked(1000, says({ Type: "x11" }).ask)).toBe(true);
  const locked: Record<string, string>[] = [
    { LockedHint: "yes" },
    { LockedHint: "" },
    // Another account is in front, or a session over ssh stands for the person.
    { State: "online" },
    { Remote: "yes" },
    // A remote desktop that does not say so (xrdp) has no seat, and logind calls it active at any time.
    { Seat: "" },
    { Type: "tty" },
    { User: "1001" },
  ];
  for (const differs of locked) expect(await isUnlocked(1000, says(differs).ask)).toBe(false);
  expect(await isUnlocked(1000, says({}, "Display=\n").ask)).toBe(false);
  expect(await isUnlocked(1000, async () => null)).toBe(false);
  const noSession: Loginctl = async (args) => (args[0] === "show-user" ? "Display=3\n" : null);
  expect(await isUnlocked(1000, noSession)).toBe(false);
});
