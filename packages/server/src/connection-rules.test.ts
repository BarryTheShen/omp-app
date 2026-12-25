import { expect, test } from "bun:test";
import { closeCode } from "./connection-rules";

test("a close is sent on with a code that may be sent", async () => {
  const codes = [1000, 1001, 1005, 1006, 1008, 1015, 4401];
  expect(codes.map(closeCode)).toEqual([1000, 1001, 1000, 1011, 1008, 1011, 4401]);
});
