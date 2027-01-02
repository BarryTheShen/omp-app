/** @vitest-environment jsdom */
import type { WorkThreadEntry } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { testPage } from "../../testPage";
import { type ReadThread, useThreadRows } from "./useThreadRows";

const chat = { kind: "chat", threadId: "chat-a", title: null };
/** Updates `e1`, `e2`, …, a minute apart, read up to the `seen`th. */
const thread = (count: number, seen: number): ReadThread => ({
  summary: { id: "thread-a", seenAt: seen * 60_000 } as ReadThread["summary"],
  entries: Array.from({ length: count }, (_, at) => ({
    id: `e${at + 1}`,
    at: (at + 1) * 60_000,
    type: "update",
    text: "More.",
    by: chat,
  })) as unknown as WorkThreadEntry[],
});

/** Draws the thread's rows, and keeps what each drawing had. */
function drawn() {
  const all: string[] = [];
  let hook: ReturnType<typeof useThreadRows> | undefined;
  function Rows({ read, asked }: { readonly read: ReadThread | null; readonly asked?: string }) {
    hook = useThreadRows(read, asked);
    all.push(hook.timeline.rows.map(({ id }) => id).join(" "));
    return null;
  }
  return { Rows, all, hook: () => hook as ReturnType<typeof useThreadRows> };
}

test("what was read as the thread was opened is folded from the first drawing on, and stays so as more comes", async () => {
  const { Rows, all, hook } = drawn();
  const { now, draw } = await testPage(<Rows read={null} />);
  all.length = 0;
  await draw(<Rows read={thread(5, 5)} />);
  // Where it opens is taken from the first of them: a drawing with every row in it would open it elsewhere.
  expect(new Set(all)).toEqual(new Set(["e1 earlier-e2 e5"]));
  // Two more, and the server has all of it as read: nothing folds while one looks.
  await draw(<Rows read={thread(7, 7)} />);
  expect(all.at(-1)).toBe("e1 earlier-e2 e5 e6 e7");
  await now(() => hook().leave());
  expect(all.at(-1)).toBe("e1 earlier-e2 e7");
});

test("opened for an entry that is folded away, it has it from the first drawing on, and it can be folded again", async () => {
  const { Rows, all, hook } = drawn();
  const { now } = await testPage(<Rows read={thread(5, 5)} asked="e3" />);
  const whole = "e1 earlier-e2 e2 e3 e4 e5";
  expect(new Set(all)).toEqual(new Set([whole]));
  await now(() => hook().onFold("earlier-e2"));
  expect(all.at(-1)).toBe("e1 earlier-e2 e5");
  let stood = true;
  await now(() => {
    stood = hook().unfold("e5");
  });
  expect(stood).toBe(false);
  await now(() => {
    stood = !hook().unfold("e4");
  });
  expect([stood, all.at(-1)]).toEqual([false, whole]);
});
