import type { AppClient } from "@omp-app/client";
import {
  type WorkThreadId,
  type WorkThreadSortedKind,
  type WorkThreadState,
  type WorkThreadSummary,
  WorkThreadsPort,
} from "@omp-app/contracts";
import { type Press, Pressed } from "../../pressed";
import { answered } from "./threads";

/** What the person changes of a thread themselves; `pinnedAt` null takes the pin off. */
export type ThreadEdit = Partial<Pick<WorkThreadSummary, "title" | "kind" | "state" | "tags">> & {
  readonly pinnedAt?: number | null;
};
export type EditOnTheWay = Press<WorkThreadId, ThreadEdit>;

const EDITS = new WeakMap<AppClient, Pressed<WorkThreadId, ThreadEdit>>();

/** The edits this page sent that the server has not answered for: every view of a thread shows them (`withEdits`). */
export function editsOnTheWay(client: AppClient): Pressed<WorkThreadId, ThreadEdit> {
  let edits = EDITS.get(client);
  if (edits === undefined) {
    edits = new Pressed();
    EDITS.set(client, edits);
  }
  return edits;
}

/** The person's changes to a thread, each shown at the press in every list and in the thread; they reject as the server does. */
export interface ThreadEdits {
  readonly pin: (id: WorkThreadId, pinned: boolean) => Promise<unknown>;
  readonly rename: (id: WorkThreadId, title: string) => Promise<unknown>;
  readonly setKind: (id: WorkThreadId, kind: WorkThreadSortedKind) => Promise<unknown>;
  readonly setState: (id: WorkThreadId, state: WorkThreadState) => Promise<unknown>;
  readonly setTags: (id: WorkThreadId, tags: readonly string[]) => Promise<unknown>;
}

export function threadEdits(client: AppClient): ThreadEdits {
  const port = () => client.port(WorkThreadsPort);
  const edits = editsOnTheWay(client);
  const press = async (
    id: WorkThreadId,
    as: ThreadEdit,
    send: () => Promise<WorkThreadSummary>,
  ): Promise<void> => answered(client, await edits.press(id, as, send));
  return {
    pin: (id, pinned) =>
      // A pin adds no entry, by which an answer is known to be newer than what the list has.
      edits.press(id, { pinnedAt: pinned ? Date.now() : null }, () =>
        port().setPinned({ id, pinned }),
      ),
    rename: (id, title) => press(id, { title }, () => port().setTitle({ id, title })),
    setKind: (id, kind) => press(id, { kind }, () => port().setKind({ id, kind })),
    setState: (id, state) => press(id, { state }, () => port().setState({ id, state })),
    setTags: (id, tags) =>
      press(id, { tags: [...tags] }, () => port().setTags({ id, tags: [...tags] })),
  };
}

/** The thread with what was pressed on it since; itself when nothing was. */
export function withEdits(
  thread: WorkThreadSummary,
  edits: readonly EditOnTheWay[],
): WorkThreadSummary {
  let shown = thread;
  for (const { on, as } of edits) {
    if (on !== thread.id) continue;
    const { pinnedAt, ...rest } = as;
    shown = { ...shown, ...rest };
    if (pinnedAt === undefined) continue;
    const { pinnedAt: _was, ...unpinned } = shown;
    shown = pinnedAt === null ? unpinned : { ...unpinned, pinnedAt };
  }
  return shown;
}
