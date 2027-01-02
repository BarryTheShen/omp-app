/** @vitest-environment jsdom */
import type { AppClient } from "@omp-app/client";
import { type ChatHelpers, SessionFilePath, ThreadId } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { testPage } from "../testPage";
import { keptHelpers } from "./keptHelpers";
import { ListHold } from "./listHold";
import { useHelperRows, useListedCounts } from "./useHelpers";

const chat = (id: string, working: number): ChatHelpers => ({
  threadId: ThreadId.parse(id),
  sessionFile: SessionFilePath.parse(`/sessions/${id}.jsonl`),
  working,
  recent: working,
});
const listed = (...chats: ChatHelpers[]) => new Map(chats.map((each) => [each.threadId, each]));

test("a chat whose last subagent has ended keeps its line while somebody aims at the list, and no longer", async () => {
  const hold = new ListHold();
  let draws = 0;
  function List({ told }: { readonly told: ReturnType<typeof listed> }) {
    draws += 1;
    const shown = [...useListedCounts(told, hold).values()];
    return shown.map(({ threadId, working }) => `${threadId} ${working}`).join(", ");
  }
  const { page, now, draw } = await testPage(<List told={listed(chat("a", 1), chat("b", 2))} />);
  await now(() => hold.set(true));
  // A mouse over the list draws nothing by itself.
  expect(draws).toBe(1);
  await draw(<List told={listed(chat("b", 1))} />);
  expect(page.textContent).toBe("b 1, a 0");
  await now(() => hold.set(false));
  expect(page.textContent).toBe("b 1");
  await draw(<List told={listed()} />);
  expect(page.textContent).toBe("");
});

test("a chat whose first subagents begin while somebody aims at the list gets its line once they no longer do", async () => {
  const hold = new ListHold();
  function List({ told }: { readonly told: ReturnType<typeof listed> }) {
    const shown = [...useListedCounts(told, hold).values()];
    return shown.map(({ threadId, working }) => `${threadId} ${working}`).join(", ");
  }
  const { page, now, draw } = await testPage(<List told={listed(chat("a", 1))} />);
  await now(() => hold.set(true));
  await draw(<List told={listed(chat("a", 2), chat("b", 3))} />);
  expect(page.textContent).toBe("a 2");
  await now(() => hold.set(false));
  expect(page.textContent).toBe("a 2, b 3");
});

test("unfolded under the mouse, a chat shows who works now and not who did when it was last looked at; then its rows hold", async () => {
  let tell: (section: object, seq: number) => void = () => undefined;
  const never = () => new Promise(() => undefined);
  const client = {
    connectionState: "open",
    hasCapability: () => true,
    onConnectionState: () => () => undefined,
    onResync: () => () => undefined,
    onOutage: () => () => undefined,
    noteEvent: () => undefined,
    quietMs: () => 10_000,
    callsWaiting: 0,
    subscribe: async (_port: unknown, _event: unknown, to?: { onEvent?: typeof tell }) => {
      tell = to?.onEvent ?? tell;
      return { onEvent: () => () => undefined, unsubscribe: async () => undefined };
    },
    port: () => ({ read: never }),
  } as unknown as AppClient;
  const agent = (id: string) => ({
    id,
    status: "running",
    agent: "task",
    index: 0,
    lastUpdate: Date.now(),
  });
  keptHelpers(client).save("chat:a", { subagents: [agent("Before")] } as never);
  const hold = new ListHold();
  function Rows() {
    const { rows, coming } = useHelperRows(client, chat("a", 1), hold);
    return `${rows.map(({ id, status }) => `${id} ${status}`).join(", ")} +${coming}`;
  }
  hold.set(true);
  const { page, now } = await testPage(<Rows />);
  expect(page.textContent).toBe("Before running +0");
  await now(() => tell({ section: "subagents", value: [agent("Now")] }, 5));
  expect(page.textContent).toBe("Now running +0");
  await now(() => tell({ section: "subagents", value: [agent("Next")] }, 6));
  expect(page.textContent).toMatch(/^Now (?!running)\w+ \+0$/);
  await now(() => hold.set(false));
  expect(page.textContent).toBe("Next running +0");
});
