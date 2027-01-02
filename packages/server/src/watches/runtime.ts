import { join } from "node:path";
import {
  AppFailure,
  type StreamKey,
  streamKey,
  type ThreadId,
  WatchCommand,
  WatchesPort,
  type WorkThreadId,
  withAppNotice,
} from "@omp-app/contracts";
import type { Logger } from "../logging/logger";
import type { PortRegistration } from "../registry/ports";
import type { WorkThreadStore } from "../threads/store";
import { goingOn, titled } from "../threads/words";
import { ChildRuns, type Runs, SystemdRuns } from "./runs";
import { Watches, WatchRefused } from "./watches";
import { watchLine } from "./words";

/** The source of the notice that tells a chat how a watch of its thread stands: the app's report. */
const WATCH_NOTICE_SOURCE = "watch";

export interface WatchesContext {
  /** The app's data folder: the list is there, and a folder with the files of the watches' runs. */
  readonly appDataDir: string;
  /** Whether the user's systemd runs the programs; else they are children of the server. */
  readonly systemd: boolean;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly threads: Pick<WorkThreadStore, "read" | "post" | "taken" | "told">;
  /** Says something to a chat, now or once it is free. */
  readonly tellChat: (chat: ThreadId, text: string) => Promise<void>;
  readonly publish: (stream: StreamKey, payload: unknown) => unknown;
  readonly now?: () => number;
  /** Another way to run the programs (tests). */
  readonly runs?: Runs;
  readonly logger?: Logger;
}

export interface WatchesRuntime {
  readonly registration: PortRegistration;
  /** `omp-app watch` on this computer; answers what it prints. */
  readonly command: (args: unknown) => Promise<{ readonly said: string }>;
  readonly watches: Watches;
}

async function refusedAsArgs<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof WatchRefused)) throw error;
    throw new AppFailure({ code: "invalid_args", message: error.message, retryable: false });
  }
}

/** The watches of this server, for its apps (`A0.watches`) and its computer's command line. */
export function createWatchesRuntime(context: WatchesContext): WatchesRuntime {
  const { threads, logger } = context;
  const now = context.now ?? Date.now;
  const folder = join(context.appDataDir, "watches");
  const changed = streamKey(WatchesPort.name, "changed");
  const watches = new Watches({
    file: join(context.appDataDir, "watches.json"),
    runs:
      context.runs ??
      (context.systemd ? new SystemdRuns(folder) : new ChildRuns(folder, context.env)),
    now,
    tell: async (thread, text, call) => {
      const by = { kind: "app" } as const;
      const { summary } = await threads.post(thread, { type: "update", text }, by, [], call);
      if (summary.owner === null || threads.taken(call)?.told === true) return;
      const said = `In thread ${thread} (${titled(summary.title)}): ${goingOn(text)}`;
      await context.tellChat(summary.owner, withAppNotice(WATCH_NOTICE_SOURCE, said));
      await threads.told(call);
    },
    changed: () => void context.publish(changed, { at: now() }),
    ...(logger === undefined ? {} : { logger }),
  });
  const thereIs = (thread: WorkThreadId | undefined): void => {
    if (thread !== undefined && threads.read(thread) === null)
      throw new WatchRefused(`There is no thread ${thread}.`);
  };

  return {
    registration: {
      port: WatchesPort,
      context,
      handlers: {
        list: () => ({ watches: watches.list() }),
        stop: (args: unknown): Promise<null> =>
          refusedAsArgs(async () => {
            const { name } = args as { name: string };
            // Stopped by a press that was asked again, or gone by itself since: it is off the list either way.
            if (watches.list().some((watch) => watch.name === name)) await watches.stop(name, true);
            return null;
          }),
      },
    },
    command: (args) =>
      refusedAsArgs(async () => {
        const read = WatchCommand.safeParse(args);
        if (!read.success)
          throw new WatchRefused(
            read.error.issues
              .map(({ path, message }) => `${path.join(".")}: ${message}`)
              .join("; "),
          );
        const command = read.data;
        switch (command.action) {
          case "add": {
            thereIs(command.thread);
            const { watch, new: isNew } = await watches.add(command);
            return { said: `${isNew ? "" : "This watch already exists. "}${watchLine(watch)}` };
          }
          case "stop":
            await watches.stop(command.name, false);
            return { said: `Stopped ${command.name}.` };
          case "list": {
            const all = watches.list();
            return {
              said:
                all.length === 0
                  ? "There are no watches. Add one with omp-app watch add."
                  : all.map(watchLine).join("\n"),
            };
          }
        }
      }),
    watches,
  };
}
