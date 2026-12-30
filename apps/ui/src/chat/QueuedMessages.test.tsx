import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { QueuedMessages } from "./QueuedMessages";
import type { ChatQueue, GoingMessage } from "./store";

vi.mock("../links/LinkEngine", () => ({
  useMessageFiles: () => ({ open: null, opening: null }),
}));

const queue = (steering: string[], followUp: string[]): ChatQueue => ({
  taken: [],
  steering,
  followUp,
  images: { steering: [], followUp: [] },
});
const goes = (text: string, name: GoingMessage["queue"]): GoingMessage => ({
  sendId: text,
  text,
  images: [],
  queue: name,
});

it("a message on its way stands where it will wait: it does not change places once omp has it", () => {
  const order = (waits: ChatQueue, going: GoingMessage[]) => {
    const html = renderToStaticMarkup(
      <QueuedMessages queue={waits} going={going} folder={vi.fn()} onTakeBack={vi.fn()} />,
    );
    return ["now", "later", "last"]
      .filter((text) => html.includes(`>${text}<`))
      .sort((a, b) => html.indexOf(`>${a}<`) - html.indexOf(`>${b}<`));
  };
  const onTheirWay = order(queue([], ["later"]), [
    goes("last", "followUp"),
    goes("now", "steering"),
  ]);
  expect(onTheirWay).toEqual(["now", "later", "last"]);
  expect(order(queue(["now"], ["later", "last"]), [])).toEqual(onTheirWay);
});
