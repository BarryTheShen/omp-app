/** What the panel's page (`webview.ts`) and the extension (`panel.ts`) say to each other. */
import type { EmbedFiles, HostContext } from "@omp-app/contracts";

/** What the extension puts in the panel's page. */
export interface PanelConfig {
  /** omp app's origin. */
  readonly app: string;
  /** The open folder, as the panel tells the app (`files` of the hello); null with no folder open. */
  readonly files: EmbedFiles | null;
  /** The chat to reopen; null for a new one. */
  readonly chat: string | null;
  /** The open file and selection when the panel opens. */
  readonly context: HostContext | null;
}

/** A question of the page to the extension. */
export type Question =
  | { readonly what: "key" }
  | { readonly what: "keep-key"; readonly key: string }
  | { readonly what: "chat"; readonly chat: string }
  | { readonly what: "tool"; readonly name: string; readonly args: Record<string, unknown> }
  /** Open an address outside VS Code (the full app, the desktop app's link); the answer says whether VS Code did. */
  | { readonly what: "open"; readonly url: string }
  /**
   * Put text the app copied in the clipboard: VS Code allows clipboard writes only for its own webview pages, not the
   * app's page framed in this one. The answer says whether VS Code did.
   */
  | { readonly what: "copy"; readonly text: string }
  /** Show a place a reply names (`file:<path>:<line>`) in the editor; the answer says whether it is a file here (#148). */
  | { readonly what: "reveal"; readonly uri: string }
  /** What the chat's edits changed in the project since the last reply ended, as Show edits pages (#148). */
  | { readonly what: "edits" };

export type ToExtension =
  | ({ readonly type: "ask"; readonly id: number } & Question)
  /** The page no longer wants an answer (omp gave the tool's call up). */
  | { readonly type: "give-up"; readonly id: number }
  /** A note's buttons: open the address setting, or load the panel again. */
  | { readonly type: "settings" }
  | { readonly type: "retry" }
  /** The app's page never said it listens in the panel (`onNoAnswer`). */
  | { readonly type: "no-answer" }
  /** A note's Connect without the proxy: the app's address goes around VS Code's proxy. */
  | { readonly type: "connect-directly" };

export type FromExtension =
  | {
      readonly ompAppExtension: 1;
      readonly type: "answer";
      readonly id: number;
      readonly value?: unknown;
      readonly error?: string;
    }
  | { readonly ompAppExtension: 1; readonly type: "context"; readonly context: HostContext | null }
  /**
   * Why the app's page has not opened yet (after `no-answer`): said over the frame until the page answers. `proxy`: the
   * app can't be reached through VS Code's proxy, so the note offers Connect without the proxy.
   */
  | {
      readonly ompAppExtension: 1;
      readonly type: "note";
      readonly text: string;
      readonly proxy?: true;
    };
