/**
 * A relay of the person's own browser as the chats' door (`door.ts`) uses it, wherever it runs: omp's relay inside this
 * server (`bridgeSide`), the one omp's native host serves for a browser on this computer (`addressSide`), or that of a
 * browser on another computer, through its carrier (`RemoteRelay`).
 */
import type { RelayBridge } from "@oh-my-pi/pi-coding-agent/tools/browser/relay/bridge";

export type Data = string | Uint8Array;

/** A tab as a relay lists it (`/json/list`). */
export interface ListedTab {
  readonly id: string;
  readonly type: string;
  readonly url: string;
  readonly title: string;
  /** "true" for the tab in front. */
  readonly active?: string;
}

/** What a relay says of itself (`/json/version`). */
export interface RelayLook {
  /** It answers. */
  readonly running: boolean;
  /** Itself and its browser; null while no browser is linked to it. */
  readonly info: Readonly<Record<string, unknown>> | null;
}

/** One connection to the relay (`/cdp`). */
export interface RelayLine {
  send(data: Data): void;
  close(): void;
}

/** What comes back on it. */
export interface RelayEar {
  receive(data: Data): void;
  /** The relay, or the way to it, ended the connection. */
  ended(): void;
}

export interface RelaySide {
  look(): Promise<RelayLook>;
  tabs(): Promise<readonly ListedTab[]>;
  /** `query` as omp asks for the connection: `?claim=<tab>` from the program that drives one tab. */
  open(query: string, ear: RelayEar): RelayLine;
}

const NO_ANSWER: RelayLook = { running: false, info: null };
/** How long one look at a relay may take. */
const LOOK_MS = 1_500;

export const textOf = (data: Data): string =>
  typeof data === "string" ? data : new TextDecoder().decode(data);

/** A text for the log: the addresses in it without what comes after their path, which may sign somebody in. */
export const withoutQueries = (text: string): string =>
  text.replace(/(\bhttps?:\/\/[^\s?#)"']+)[?#][^\s)"']*/g, "$1");

/** omp's relay inside this server. It outlives the browser's own line: a tab is where it was once the browser is back. */
export function bridgeSide(bridge: RelayBridge): RelaySide {
  return {
    look: async () => ({ running: true, info: bridge.ready ? bridge.versionInfo("") : null }),
    tabs: async () => bridge.listTargets() as unknown as readonly ListedTab[],
    open: (query, ear) => {
      let open = true;
      const id = bridge.cdpConnected(
        {
          send: (text) => {
            if (open) ear.receive(text);
          },
          close: () => {
            if (!open) return;
            open = false;
            bridge.cdpClosed(id);
            ear.ended();
          },
        },
        new URLSearchParams(query).get("claim") ?? undefined,
      );
      return {
        send: (data) => {
          if (open) bridge.cdpMessage(id, textOf(data));
        },
        close: () => {
          if (!open) return;
          open = false;
          bridge.cdpClosed(id);
        },
      };
    },
  };
}

/** A relay at an address of this computer (`http://127.0.0.1:<port>`): a native host's, or another program's. */
export function addressSide(base: string): RelaySide {
  const ask = (path: string) =>
    fetch(`${base}${path}`, { signal: AbortSignal.timeout(LOOK_MS) }).catch(() => null);
  return {
    look: async () => {
      const answer = await ask("/json/version");
      if (answer === null) return NO_ANSWER;
      // 503: it runs, and no browser is linked to it yet.
      if (!answer.ok) {
        await answer.body?.cancel();
        return { running: true, info: null };
      }
      const info = (await answer.json().catch(() => null)) as Record<string, unknown> | null;
      return info === null ? NO_ANSWER : { running: true, info };
    },
    tabs: async () => {
      const answer = await ask("/json/list");
      return answer?.ok ? ((await answer.json().catch(() => [])) as readonly ListedTab[]) : [];
    },
    open: (query, ear) => {
      const socket = new WebSocket(`${base.replace(/^http/, "ws")}/cdp${query}`);
      socket.binaryType = "arraybuffer";
      const waiting: Data[] = [];
      let open = true;
      const end = () => {
        if (!open) return;
        open = false;
        ear.ended();
      };
      socket.onopen = () => {
        for (const data of waiting.splice(0)) socket.send(data);
      };
      socket.onmessage = ({ data }) => {
        if (open)
          ear.receive(typeof data === "string" ? data : new Uint8Array(data as ArrayBuffer));
      };
      socket.onclose = end;
      socket.onerror = end;
      return {
        send: (data) => {
          if (!open) return;
          if (socket.readyState === WebSocket.OPEN) socket.send(data);
          else waiting.push(data);
        },
        close: () => {
          open = false;
          socket.close(1000);
        },
      };
    },
  };
}
