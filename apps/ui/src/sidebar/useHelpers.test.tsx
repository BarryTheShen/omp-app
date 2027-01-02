/** @vitest-environment jsdom */
import { type ChatHelpers, SessionFilePath, ThreadId } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { testPage } from "../testPage";
import { ListHold } from "./listHold";
import { useListedCounts } from "./useHelpers";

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
