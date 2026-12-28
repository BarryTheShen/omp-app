/**
 * The jobs given to agents that the server has not answered for, kept on this device as a thread's messages are
 * (`outbox.ts`): one given on a bad line goes on after a reload or a restart of the app. The server takes a `call` once.
 */
import type { AppClient } from "@omp-app/client";
import {
  type AgentId,
  type AgentJob,
  AgentsPort,
  type WorkThreadImageUpload,
} from "@omp-app/contracts";
import { deviceKeeper } from "../chat/drafts";
import { postBack } from "../panels/workbench/kept";

export interface GivenJob {
  readonly agent: AgentId;
  /** This giving's own id, the same for each try. */
  readonly call: string;
  readonly text: string;
  readonly images: readonly WorkThreadImageUpload[];
}

const KEPT = "agent-jobs";

function keptIn(raw: string | undefined): readonly GivenJob[] {
  try {
    return JSON.parse(raw ?? "[]") as GivenJob[];
  } catch {
    return [];
  }
}

/** The changes of what is kept, one after the other. */
let kept: Promise<unknown> = Promise.resolve();
const keep = (call: string, given: readonly GivenJob[]): void => {
  kept = kept
    .then(() =>
      deviceKeeper().update(KEPT, (raw) => {
        const next = [...keptIn(raw).filter((each) => each.call !== call), ...given];
        return next.length === 0 ? undefined : JSON.stringify(next);
      }),
    )
    // Kept nowhere (a private window): it goes on its way all the same.
    .catch(() => undefined);
};

/** The calls of this run: what is kept of another is an earlier run's. */
const mine = new Set<string>();

/** Gives an agent a job; a failure is the caller's, who has its words. */
export async function giveJob(client: AppClient, job: GivenJob): Promise<AgentJob> {
  const { agent, call, text, images } = job;
  mine.add(call);
  keep(call, [job]);
  try {
    return await client
      .port(AgentsPort)
      .give({ id: agent, text, call, ...(images.length === 0 ? {} : { images: [...images] }) });
  } finally {
    keep(call, []);
  }
}

const RESUMED = new WeakSet<AppClient>();
/** Gives, once for each connection, what an earlier run of the app left; one that fails goes back into its box. */
export async function giveLeftJobs(client: AppClient): Promise<void> {
  if (RESUMED.has(client)) return;
  RESUMED.add(client);
  const raw = await kept.then(() => deviceKeeper().get(KEPT)).catch(() => undefined);
  for (const job of keptIn(raw).filter(({ call }) => !mine.has(call)))
    giveJob(client, job).catch(() =>
      postBack(client, { box: `new:agent:${job.agent}`, text: job.text, images: job.images }),
    );
}
