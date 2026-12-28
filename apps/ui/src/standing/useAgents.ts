/**
 * The agents of the chat list and one agent's page, kept current, with what was pressed in them at once: for the web and
 * the iPhone app, no DOM.
 */
import type { AppClient } from "@omp-app/client";
import {
  AGENTS_SECTION,
  type Agent,
  type AgentId,
  type AgentJob,
  AgentPage,
  type AgentRow,
  AgentsPort,
  AgentsResult,
  AppFailure,
  type FolderPath,
  type WorkThreadImageUpload,
} from "@omp-app/contracts";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { follow } from "../follow";
import { checkedBy, lastSeen, lastSeenOf } from "../lastSeen";
import { useWaitProbe } from "../perf/waits";
import { Pressed } from "../pressed";
import { keepSameList } from "../same";
import { useStatusSection } from "../status/useStatus";
import { usePresses } from "../useAtPress";
import { giveJob, giveLeftJobs } from "./jobsGoing";
import { newAgent } from "./words";

const NONE: readonly AgentRow[] = [];

/** Whether the server has agents: one from before them has no section for them either. */
export const hasAgents = (client: Pick<AppClient, "hasCapability">): boolean =>
  client.hasCapability("host.agents");

const keptList = lastSeen<AgentsResult>("agents", checkedBy(AgentsResult));

/** The agents whose deletion is on its way: out of the list from the press on. */
const going = new Pressed<AgentId, true>();

/** The agents with their open jobs, the first made first; `read` once the server has said them. */
export function useAgents(client: AppClient): {
  readonly agents: readonly AgentRow[];
  /** How many of their jobs may work at once; null while the server has not said. */
  readonly atWork: number | null;
  readonly read: boolean;
} {
  const { value } = useStatusSection<unknown>(client, "app", AGENTS_SECTION);
  const told = useMemo(() => {
    const parsed = AgentsResult.safeParse(value);
    return parsed.success ? parsed.data : null;
  }, [value]);
  const [before] = useState(() => keptList.get() ?? null);
  const shown = useRef(before?.agents ?? NONE);
  if (told !== null) shown.current = keepSameList(shown.current, told.agents);
  useEffect(() => {
    if (told !== null) keptList.set(told);
  }, [told]);
  const read = told !== null || before !== null;
  useEffect(() => {
    if (told !== null) void giveLeftJobs(client);
  }, [client, told]);
  useWaitProbe(client, "chat list: agents", !read && hasAgents(client), "chat list");
  const all = shown.current;
  const away = useSyncExternalStore(going.subscribe, going.getSnapshot);
  const agents = useMemo(
    () => (away.length === 0 ? all : all.filter(({ id }) => away.every(({ on }) => on !== id))),
    [all, away],
  );
  return { agents, atWork: (told ?? before)?.atWork ?? null, read };
}

/** The pages opened last on this device, for the next opening. */
const keptPage = lastSeenOf<AgentPage>("agent-page", 8, checkedBy(AgentPage));

/** An agent's name as this device knows it. */
export const agentNamed = (id: AgentId): string =>
  keptPage(id).get()?.agent.name ??
  keptList.get()?.agents.find((agent) => agent.id === id)?.name ??
  "Agent";

/** The folder its chats work in, where the links in its texts start; null while this device does not know it. */
export const agentFolder = (id: AgentId): FolderPath | null =>
  keptList.get()?.agents.find((agent) => agent.id === id)?.folder ?? null;

/** Whether an agent's chats work in this folder. */
export const isAgentFolder = (folder: FolderPath): boolean =>
  keptList.get()?.agents.some((agent) => agent.folder === folder) ?? false;

/** Makes an agent and gives back its id; its page is there at once. */
export async function makeAgent(
  client: AppClient,
  name: string,
  brief: string,
  taken: readonly AgentId[],
): Promise<AgentId> {
  const agent = newAgent(name, brief, taken, Date.now());
  const page = await client.port(AgentsPort).save({ agent, revision: null });
  keptPage(agent.id).set(page);
  return agent.id;
}

/**
 * What a change makes of the agent as it is when its turn comes. Over an agent that has it already it changes nothing: the
 * press shows a moment longer than the server's answer takes.
 */
type Change = (agent: Agent) => Agent;

/** A job as its page shows it while the server has not answered for it. */
export interface JobOnItsWay {
  readonly call: string;
  readonly title: string;
}

export interface AgentPageState {
  /** The page with the changes on their way in it; null until it was read once. */
  readonly page: AgentPage | null;
  /** Why it could not be read; `gone`: the agent is not there any more. */
  readonly problem: string | null;
  readonly gone: boolean;
  /** Changes the agent, at once here; `on` names what is changed. Rejects with the server's reason. */
  readonly change: (on: string, how: Change) => Promise<void>;
  /** Gives it a job. `call` is this giving's own id, the same for each try. */
  readonly give: (
    call: string,
    text: string,
    images: readonly WorkThreadImageUpload[],
  ) => Promise<AgentJob>;
  readonly onItsWay: readonly JobOnItsWay[];
  readonly stopJob: (job: string) => Promise<void>;
  /** The jobs whose Stop was pressed and not answered yet. */
  readonly stopping: ReadonlySet<string>;
  /** Takes the agent away; one that is gone already is as good. */
  readonly remove: () => Promise<void>;
}

const messageOf = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/** The first line of a job's words, as the server names it by. */
const titleOf = (text: string): string =>
  text
    .split("\n")
    .find((line) => line.trim() !== "")
    ?.trim() ?? "A job";

/** One agent's page, read again at each change of the agent or its jobs. */
export function useAgentPage(client: AppClient, id: AgentId): AgentPageState {
  const [page, setPage] = useState<AgentPage | null>(() => keptPage(id).get() ?? null);
  const [problem, setProblem] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  /** The page as the server said it last, for the change whose turn it is. */
  const newest = useRef<AgentPage | null>(null);
  /** The newest reading, under way or done. */
  const reading = useRef<Promise<unknown>>(Promise.resolve());
  const take = useCallback(
    (read: AgentPage): void => {
      if (newest.current !== null && read.revision < newest.current.revision) return;
      newest.current = read;
      keptPage(id).set(read);
      setPage(read);
      setProblem(null);
      setGone(false);
    },
    [id],
  );
  const read = useCallback(
    (): Promise<AgentPage> => client.port(AgentsPort).read({ id }),
    [client, id],
  );
  useEffect(() => {
    let active = true;
    newest.current = null;
    setPage(keptPage(id).get() ?? null);
    setProblem(null);
    setGone(false);
    let asked = 0;
    let taken = 0;
    const look = (): void => {
      asked += 1;
      const mine = asked;
      reading.current = read().then(
        (now) => {
          // An answer that a later question's overtook is older than what is shown.
          if (!active || mine < taken) return;
          taken = mine;
          take(now);
        },
        (failure: unknown) => {
          if (!active) return;
          setProblem(messageOf(failure));
          setGone(failure instanceof AppFailure && failure.appError.code === "not_found");
        },
      );
    };
    look();
    const stopChanges = follow(client.subscribe(AgentsPort, "changed"), ({ agent }) => {
      if (agent === null || agent === id) look();
    });
    const stopOutages = client.onOutage(look);
    return () => {
      active = false;
      stopChanges();
      stopOutages();
    };
  }, [client, id, read, take]);
  useWaitProbe(client, "agent: page", page === null && problem === null, "agent");

  // One after another: each save names the revision the one before it made.
  const [changes, changing] = usePresses<string, Change>({ oneLane: true });
  const change = useCallback(
    (on: string, how: Change): Promise<void> =>
      changes.press(on, how, async () => {
        const save = async (from: AgentPage): Promise<AgentPage> =>
          client.port(AgentsPort).save({ agent: how(from.agent), revision: from.revision });
        const before = newest.current ?? (await read());
        try {
          take(await save(before));
        } catch (failure) {
          // Changed on another device meanwhile: the same change once more, on what is there now.
          const now = await read();
          if (now.revision === before.revision) throw failure;
          take(await save(now));
        }
      }),
    [client, changes, read, take],
  );
  const shown = useMemo(
    () =>
      page === null || changing.length === 0
        ? page
        : { ...page, agent: changing.reduce((agent, { as }) => as(agent), page.agent) },
    [page, changing],
  );

  const [gives, giving] = usePresses<string, string>();
  /** The jobs the server made of what was given, by the giving's id. */
  const made = useRef(new Map<string, string>());
  const give = useCallback(
    (call: string, text: string, images: readonly WorkThreadImageUpload[]): Promise<AgentJob> =>
      gives.press(call, titleOf(text), async () => {
        const job = await giveJob(client, { agent: id, call, text, images });
        made.current.set(call, job.id);
        await reading.current;
        return job;
      }),
    [client, id, gives],
  );
  const onItsWay = useMemo(
    () =>
      giving
        .map(({ on, as }) => ({ call: on, title: as }))
        .filter(({ call }) => !page?.jobs.some((job) => job.id === made.current.get(call))),
    [giving, page],
  );

  const [stops, stopped] = usePresses<string, true>();
  const stopJob = useCallback(
    (job: string): Promise<void> =>
      stops.press(job, true, async () => {
        await client.port(AgentsPort).stopJob({ job });
        await reading.current;
      }),
    [client, stops],
  );
  const stopping = useMemo(() => new Set(stopped.map(({ on }) => on)), [stopped]);

  const remove = useCallback(async (): Promise<void> => {
    try {
      await going.press(id, true, () => client.port(AgentsPort).remove({ id }));
    } catch (failure) {
      if (!(failure instanceof AppFailure && failure.appError.code === "not_found")) throw failure;
    }
  }, [client, id]);

  return { page: shown, problem, gone, change, give, onItsWay, stopJob, stopping, remove };
}
