import { expect, test } from "bun:test";
import { shownAtLaunch } from "../src/tours/launch";

const updates = [{ id: "u3" }, { id: "u2" }, { id: "u1" }];

test("What's new shows itself once for a phone that never saw it, then only for updates that came since", () => {
  expect(shownAtLaunch(updates, { update: null, basicsOffered: false, toursDone: [] })).toEqual({
    kind: "welcome",
  });
  expect(shownAtLaunch(updates, { update: null, basicsOffered: true, toursDone: [] })).toBeNull();
  expect(shownAtLaunch(updates, { update: "u3", basicsOffered: true, toursDone: [] })).toBeNull();
  expect(shownAtLaunch(updates, { update: "u1", basicsOffered: true, toursDone: [] })).toEqual({
    kind: "news",
    fresh: ["u3", "u2"],
  });
  // An update id no longer listed calls nothing new.
  expect(shownAtLaunch(updates, { update: "gone", basicsOffered: true, toursDone: [] })).toBeNull();
});
