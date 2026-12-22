/** What the Dashboard and the Usage tab showed last, kept in the phone's files (`lastSeenFiles`). */
import { beforeEach, expect, test } from "bun:test";
import { files } from "./fakeFiles";

const { lastSeenFiles } = await import("../src/lastSeenFiles");
const { keepLastSeenIn, lastSeen } = await import("../../ui/src/lastSeen");

const spent = () =>
  lastSeen("spent", (stored) => (typeof stored === "number" ? stored : undefined));
/** A launch, or a switch to another server: the app connects, and nothing is in memory. */
const launch = (origin: string) => keepLastSeenIn(lastSeenFiles(origin));

beforeEach(() => files.clear());

test("a number shown before is there at the next launch, for that server only", () => {
  launch("https://one.example");
  spent().set(4);
  launch("https://one.example");
  expect(spent().get()).toBe(4);
  launch("https://two.example");
  expect(spent().get()).toBeUndefined();
});

test("a value another version of the app wrote is not shown", () => {
  launch("https://one.example");
  spent().set(4);
  for (const file of files.keys()) files.set(file, '{"old":true}');
  launch("https://one.example");
  expect(spent().get()).toBeUndefined();
});
