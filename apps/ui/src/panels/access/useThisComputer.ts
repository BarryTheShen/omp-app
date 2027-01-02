/** Agent access on the computer this desktop window runs on: what its agent says, and what the window can do there. */
import type { AppClient } from "@omp-app/client";
import { type AccessMachine, DevicesPort } from "@omp-app/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { clock } from "../../clock";
import { type Bridge, desktopBridge, refusalText } from "../../desktop/bridge";
import { type Act, plainTerminalText, REORDERING, type Session, type Status } from "./grants";

/** What the desktop app says of agent access on its own computer (`access_here` in apps/desktop). */
export interface Here {
  readonly installed: boolean;
  readonly setUp: boolean;
  readonly linked: { readonly server: string; readonly alias: string } | null;
  /** Linked to the server this window shows. */
  readonly here: boolean;
  /** The name agents will use for it. */
  readonly name: string;
}

/** What setup or remove did: what stands in the way, and each change made to the computer. */
export interface Done {
  readonly title: string;
  readonly ok: boolean;
  readonly problems: readonly string[];
  readonly changes: readonly string[];
}

/** The most of a session's terminal text kept on screen. */
const TEXT_KEPT = 60_000;
/** How often the panel asks this computer's agent what happened. */
const POLL_MS = 1_000;
/** What the panel says while the setup runs: its button shows it. */
export const SETTING_UP = "Setting up…";

const asHere = (value: unknown): Here | null =>
  typeof value === "object" && value !== null && "setUp" in value ? (value as Here) : null;

const asStatus = (value: unknown): Status | null =>
  typeof value === "object" && value !== null && "state" in value ? (value as Status) : null;

/** A piece of output as bytes; nothing for one that is not base64 (the live view goes on). */
const outputBytes = (base64: string): Uint8Array => {
  try {
    return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  } catch {
    return new Uint8Array();
  }
};

/**
 * The computer this window runs on, while it can be controlled from here. Null in a browser, and in a desktop app
 * without agent access.
 */
export function useThisComputer(
  client: AppClient,
  machines: readonly AccessMachine[] | null,
  /** The computer joined or left this server's list. */
  onLinked: () => void,
) {
  const [bridge] = useState<Bridge | null>(desktopBridge);
  const [here, setHere] = useState<Here | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  /** What is being done, as its button says it; null while nothing is. */
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [sessions, setSessions] = useState<readonly Session[]>([]);
  const [, setTick] = useState(0);
  const after = useRef(0);
  /** The sessions as last told, by stream; the shown list is a copy of these, newest first. */
  const told = useRef(new Map<number, Session>());
  /** Each session's own decoder: a character split between two pieces of output comes out whole. */
  const decoders = useRef(new Map<number, TextDecoder>());

  const read = useCallback(() => {
    if (bridge === null) return;
    bridge
      .invoke("access_here")
      .then((value) => setHere(asHere(value)))
      // A desktop app without agent access: nothing to show.
      .catch(() => setHere(null));
  }, [bridge]);

  useEffect(read, [read]);

  // This computer's own record says which server it is linked to; that server's list says whether it still is.
  const alias = here?.here === true ? (here.linked?.alias ?? null) : null;
  const machine = machines?.find((each) => each.alias === alias) ?? null;
  const linkedHere = machine !== null;
  const forgotten = alias !== null && !linkedHere;
  // Linked to another server: this panel still controls it, and can move it here.
  const elsewhere =
    here?.setUp === true && here.linked !== null && !here.here ? here.linked.server : null;
  const controls = linkedHere || elsewhere !== null;

  const readStatus = useCallback(() => {
    bridge
      ?.invoke("access_status")
      .then((value) => setStatus(asStatus(value)))
      .catch((failure: unknown) => setFailed(refusalText(failure)));
  }, [bridge]);

  // While linked (here or to another server): the switch's state, then what the agent tells, read on from where the
  // panel left off.
  useEffect(() => {
    if (bridge === null || !controls) return;
    readStatus();
    let live = true;
    const take = (events: unknown): void => {
      if (!live || !Array.isArray(events) || events.length === 0) return;
      let stateChanged = false;
      for (const { n, event } of events as { n: number; event: Record<string, unknown> }[]) {
        after.current = n;
        if (
          event.type === "state" ||
          event.type === "folders" ||
          event.type === "chats" ||
          event.type === "jobs"
        )
          stateChanged = true;
        if (event.type !== "wrapper") continue;
        const chat = typeof event.chat === "string" ? event.chat : undefined;
        const each = event.event as {
          type: string;
          stream: number;
          command?: string;
          startedAt?: string;
          bytes?: string;
          exitCode?: number | null;
        };
        const was = told.current.get(each.stream) ?? {
          stream: each.stream,
          ...(chat === undefined ? {} : { chat }),
          commands: [],
          text: "",
        };
        let { commands, text } = was;
        if (each.type === "start") {
          const at = each.startedAt === undefined ? "" : `  (${clock(each.startedAt)})`;
          const command = (each.command ?? "").replace(REORDERING, "");
          commands = [...commands, { text: `${command}${at}`, exit: null }];
        } else if (each.type === "output" && each.bytes !== undefined) {
          let decoder = decoders.current.get(each.stream);
          if (decoder === undefined) {
            decoder = new TextDecoder();
            decoders.current.set(each.stream, decoder);
          }
          const bytes = outputBytes(each.bytes);
          text = (text + plainTerminalText(decoder.decode(bytes, { stream: true }))).slice(
            -TEXT_KEPT,
          );
        } else if (each.type === "end") {
          const last = commands.at(-1);
          if (last !== undefined)
            commands = [
              ...commands.slice(0, -1),
              { text: last.text, exit: String(each.exitCode ?? "?") },
            ];
        }
        told.current.set(each.stream, { ...was, commands, text });
      }
      // Newest session first.
      setSessions([...told.current.values()].sort((a, b) => b.stream - a.stream));
      if (stateChanged) readStatus();
    };
    // One read at a time: a slow answer never has a second read take the same events.
    let reading = false;
    const poll = setInterval(() => {
      if (reading) return;
      reading = true;
      bridge
        .invoke("access_events", { after: after.current })
        .then(take)
        .catch(() => undefined)
        .finally(() => {
          reading = false;
        });
    }, POLL_MS);
    // The minutes left count down without a word from the agent.
    const tick = setInterval(() => setTick((was) => was + 1), 30_000);
    return () => {
      live = false;
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [bridge, controls, readStatus]);

  if (bridge === null || here === null || !here.installed) return null;

  /** One of the switch's commands: the agent answers with its status. */
  const act: Act = (command, saying, args, then) => {
    setBusy(saying);
    setFailed(null);
    bridge
      .invoke(command, args)
      .then((value) => {
        setStatus((was) => asStatus(value) ?? was);
        then?.();
      })
      .catch((failure: unknown) => setFailed(refusalText(failure)))
      .finally(() => setBusy(null));
  };

  const finished = (title: string, answer: unknown): void => {
    const result = answer as Partial<Done>;
    setDone({
      title,
      ok: result.ok === true,
      problems: result.problems ?? [],
      changes: result.changes ?? [],
    });
  };

  const setUp = (moving: boolean): void => {
    setBusy(SETTING_UP);
    setDone(null);
    setFailed(null);
    client
      .port(DevicesPort)
      .newCode({})
      .then(({ code }) => bridge.invoke("access_set_up_here", { code, moving }))
      .then((answer) => {
        finished(moving ? "Agent access moved to this server." : "Setup is complete.", answer);
        told.current.clear();
        setSessions([]);
        // The switch as the agent now says: a move keeps the panel in control, so nothing else reads it again.
        readStatus();
        onLinked();
      })
      .catch((failure: unknown) => setFailed(refusalText(failure)))
      .finally(() => {
        setBusy(null);
        read();
      });
  };

  const remove = (): void => {
    setBusy("Removing agent access…");
    setDone(null);
    setFailed(null);
    bridge
      .invoke("access_remove")
      .then((answer) => {
        finished("Agent access was removed.", answer);
        setStatus(null);
        told.current.clear();
        setSessions([]);
        onLinked();
      })
      .catch((failure: unknown) => setFailed(refusalText(failure)))
      .finally(() => {
        setBusy(null);
        read();
      });
  };

  return {
    here,
    /** This computer in the server's list; null while it is not in it. */
    machine,
    elsewhere,
    forgotten,
    controls,
    status: controls ? status : null,
    sessions,
    busy,
    done,
    failed,
    act,
    setUp,
    remove,
  };
}

export type ThisComputerNow = NonNullable<ReturnType<typeof useThisComputer>>;
