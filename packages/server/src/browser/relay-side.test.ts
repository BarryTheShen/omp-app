import { expect, test } from "bun:test";
import { withoutQueries } from "./relay-side";

test("the log has no address with what comes after its path", () => {
  expect(
    withoutQueries(
      "Error: Cannot attach to https://login.example/back?code=abc&state=d (tab 7), nor http://a.test/#token=e.",
    ),
  ).toBe("Error: Cannot attach to https://login.example/back (tab 7), nor http://a.test/");
  expect(withoutQueries("Is it there? No #7")).toBe("Is it there? No #7");
});
