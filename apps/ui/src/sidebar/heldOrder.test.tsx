// @vitest-environment jsdom
import { expect, it } from "vitest";
import { testPage } from "../testPage";
import { useHeldOrder } from "./heldOrder";
import { ListHold } from "./listHold";

const List = ({
  hold,
  ids,
  of = "one",
}: {
  readonly hold: ListHold;
  readonly ids: string;
  readonly of?: string;
}) => <p>{useHeldOrder(hold, of)(ids.split(" ")).join(" ")}</p>;

it("a chat that begins to work moves up only once nobody aims at the list", async () => {
  const hold = new ListHold();
  const { page, now, draw } = await testPage(<List hold={hold} ids="a b c" />);
  hold.set(true);
  // c begins to work, d is new and b is deleted.
  await draw(<List hold={hold} ids="c d a" />);
  expect(page.textContent).toBe("a c d");
  await now(() => hold.set(false));
  expect(page.textContent).toBe("c d a");
});

it("another folder's list begins in its own order, also while somebody aims", async () => {
  const hold = new ListHold();
  const { page, draw } = await testPage(<List hold={hold} ids="a b c" />);
  hold.set(true);
  await draw(<List hold={hold} ids="c b a" of="two" />);
  expect(page.textContent).toBe("c b a");
});
