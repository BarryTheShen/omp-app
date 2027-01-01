import { WorkThreadPlans } from "@omp-app/contracts";
import { expect, it } from "vitest";
import { planWords } from "./plans";

const NOW = new Date(2027, 0, 2, 11).getTime();
const at = new Date(2027, 0, 1, 14, 40).getTime();

it("says how the plan stands, and when you said yes in the reader's own day", () => {
  expect(planWords({ stands: "waits", at }, NOW)).toBe("The plan is waiting for your approval");
  expect(planWords({ stands: "yes", at: NOW }, NOW)).toBe("You said yes, 11:00 AM");
  expect(planWords({ stands: "yes", at }, NOW)).toBe("You said yes, yesterday 2:40 PM");
  expect(planWords({ stands: "answered", at }, NOW)).toBe(
    "You answered the plan, yesterday 2:40 PM",
  );
  expect(planWords({ stands: "changes", at }, NOW)).toBe("You asked for changes");
  expect(planWords({ stands: "no", at }, NOW)).toBe("You declined");
});

it("leaves out what a newer server says and this app does not know, and keeps the others", () => {
  const told = { one: { stands: "later", at }, two: { stands: "no", at, why: "x" } };
  expect(WorkThreadPlans.parse(told)).toEqual({ one: null, two: { stands: "no", at } });
});
