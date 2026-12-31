/**
 * The status hub (`A0.status`, plan `.data/docs/status-stream/PLAN.md` module 2): one stream per scope (the app, its
 * Workbench, or one chat) carrying its sections (jobs, subagents, numbers, running chats, to-dos, limits) a section at a time. A section
 * is read only while its scope's stream has a subscriber, on its source's own change signal or every `everyMs`, one read
 * at a time, and published only when its value changed. `read` answers with what was published and the stream's seq, so
 * a page reads and follows in one round trip, and resumes after a reconnect from its last event without reading.
 */
import {
  type StatusChange,
  StatusPort,
  type StatusRead,
  type StatusScope,
  type StreamKey,
  streamKey,
} from "@omp-app/contracts";
import type { PortRegistration } from "../../registry/ports";
import type { ReplayPart, StreamActivityListener } from "../../replay";

/** One section of a scope's status and where it comes from. */
export interface StatusSection {
  readonly name: string;
  /** The scopes it belongs to: the app's, its Workbench's, or every chat's. */
  readonly scope: "app" | "threads" | "chat";
  /** Its value now; for a chat's section, of the chat `threadId`. */
  read(threadId: string | null): Promise<unknown>;
  /** Its source's own signal that it may have changed; without one it is read every `everyMs` while followed. */
  readonly watch?: (threadId: string | null, changed: () => void) => () => void;
  readonly everyMs?: number;
}

/** The timer the hub reads on; tests give their own. */
export interface StatusTimer {
  setInterval(run: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface StatusContext {
  readonly sections: readonly StatusSection[];
  /** Each section's change is a whole state: a replay carries only its newest (`latest`). */
  readonly publish: (stream: StreamKey, payload: StatusChange, part: ReplayPart) => unknown;
  readonly latestSeq: (stream: StreamKey) => number;
  readonly registerStreamActivity: (prefix: string, listener: StreamActivityListener) => () => void;
  readonly timer?: StatusTimer;
  /** A section that failed to read, for the log. */
  readonly failed?: (section: string, scope: string, error: unknown) => void;
}

/** A section's reads every second when its source gives no change signal. */
export const STATUS_EVERY_MS = 1_000;

const REAL_TIMER: StatusTimer = {
  setInterval: (run, ms) => setInterval(run, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

/** A followed section: its last published value (as JSON, to tell a change), and its read in flight. */
interface Followed {
  json?: string;
  value?: unknown;
  reading?: Promise<void>;
  again: boolean;
  stop: () => void;
}

const scopeOf = (stream: StreamKey): StatusScope => stream.split("/").slice(2).join("/");

export function createStatusRuntime(context: StatusContext): {
  readonly registration: PortRegistration;
  readonly stop: () => void;
} {
  const timer = context.timer ?? REAL_TIMER;
  /** Each followed scope's sections. */
  const followed = new Map<StatusScope, Map<string, Followed>>();
  const streamOf = (scope: StatusScope): StreamKey => streamKey(StatusPort.name, "changed", scope);
  const threadOf = (scope: StatusScope): string | null =>
    scope.startsWith("chat:") ? scope.slice("chat:".length) : null;
  const sectionsOf = (scope: StatusScope): readonly StatusSection[] =>
    context.sections.filter(
      (section) => section.scope === (scope.startsWith("chat:") ? "chat" : scope),
    );

  /** Reads a followed section, one read at a time (a change meanwhile reads it once more after), and publishes a change. */
  const refresh = (scope: StatusScope, section: StatusSection, state: Followed): Promise<void> => {
    if (state.reading !== undefined) {
      state.again = true;
      return state.reading;
    }
    state.reading = (async () => {
      do {
        state.again = false;
        try {
          const value = await section.read(threadOf(scope));
          if (followed.get(scope)?.get(section.name) !== state) return;
          const json = JSON.stringify(value) ?? "null";
          if (json === state.json) continue;
          state.json = json;
          state.value = value;
          // A page subscribing from the stream's start got every value each section ever had: a stream followed again
          // (each reload) publishes them all again, and 20 old ones came before a chat's open on a slow link (Dec 21).
          context.publish(
            streamOf(scope),
            { section: section.name, value },
            { key: section.name, latest: true },
          );
        } catch (error) {
          context.failed?.(section.name, scope, error);
        }
      } while (state.again);
    })().finally(() => {
      state.reading = undefined;
      // It changed in the moment between the last look and this: nobody else would read it before its next change.
      return state.again ? refresh(scope, section, state) : undefined;
    });
    return state.reading;
  };

  const follow = (scope: StatusScope): void => {
    if (followed.has(scope)) return;
    const states = new Map<string, Followed>();
    followed.set(scope, states);
    for (const section of sectionsOf(scope)) {
      const state: Followed = { again: false, stop: () => undefined };
      states.set(section.name, state);
      const changed = (): void => void refresh(scope, section, state);
      if (section.watch !== undefined) {
        state.stop = section.watch(threadOf(scope), changed);
      } else {
        const handle = timer.setInterval(changed, section.everyMs ?? STATUS_EVERY_MS);
        state.stop = () => timer.clearInterval(handle);
      }
      changed();
    }
  };

  const unfollow = (scope: StatusScope): void => {
    const states = followed.get(scope);
    if (states === undefined) return;
    followed.delete(scope);
    for (const state of states.values()) state.stop();
  };

  const stopActivity = context.registerStreamActivity(
    `${StatusPort.name}/changed/`,
    (stream, active) => {
      const scope = scopeOf(stream);
      if (active) follow(scope);
      else unfollow(scope);
    },
  );

  const handlers = {
    read: async (args: unknown): Promise<StatusRead> => {
      const { scope } = args as { readonly scope: StatusScope };
      const states = followed.get(scope);
      const sections: Record<string, unknown> = {};
      if (states !== undefined) {
        // Followed: what was published, once the reads under way are in (a read sent beside the subscribe waits for
        // the stream's first reads), with the seq the stream goes on from.
        await Promise.all([...states.values()].map((state) => state.reading));
        for (const [name, state] of states)
          if (state.json !== undefined) sections[name] = state.value;
        return { sections, seq: context.latestSeq(streamOf(scope)) };
      }
      // Not followed: read now. Whoever follows it meanwhile hears of what changes, and by a seq taken after the reads
      // this answer looked newer than that: a chat just made an agent stood under Chats until something else changed.
      const seq = context.latestSeq(streamOf(scope));
      await Promise.all(
        sectionsOf(scope).map(async (section) => {
          try {
            sections[section.name] = await section.read(threadOf(scope));
          } catch (error) {
            context.failed?.(section.name, scope, error);
          }
        }),
      );
      return { sections, seq };
    },
  };

  return {
    registration: { port: StatusPort, handlers },
    stop() {
      stopActivity();
      for (const scope of [...followed.keys()]) unfollow(scope);
    },
  };
}
