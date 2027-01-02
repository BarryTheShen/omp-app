import type { SessionFilePath, TaskTarget, ThreadId, UsagePauseHold } from "@omp-app/contracts";
import type {
  ApproveAnswer,
  ApproveDialog,
  ChatHostHello,
  ChatHostImage,
  ChatHostMethod,
  ChatHostMethodMap,
  QueuedMessage,
  SummedUpForAnother,
} from "@omp-app/contracts/chat-host";
import type { CommandSession } from "../../modules/A1/gateway/command-session";
import type { OmpProcess } from "../../process";
import type { PortHandlerContext, PortRegistration } from "../../registry/ports";
import { createAppPortRegistration } from "./app";
import {
  type ChatSessionPortRegistration,
  createChatSessionPortRuntime,
  type WaitingAsks,
} from "./chat-session";
import type { A0PortContext, ThreadBootstrap } from "./context";
import type { TaskDelivery } from "./tasks";

export * from "./app";
export * from "./app-updates";
export * from "./browser/browser";
export * from "./chat-search/index";
export * from "./chat-search/port";
export { readChatSearchConfig } from "./chat-search/settings";
export * from "./chat-session";
export * from "./context";
export * from "./devices";
export * from "./moments";
export * from "./questions";
export * from "./running-chats";
export * from "./shares/shares";
export * from "./shares/stats";
export * from "./stats";
export * from "./status";
export * from "./tasks";
export * from "./todos";
export * from "./work-threads";

/**
 * Main's registry composition seam. Add the returned registrations to `createPortRegistry([...])`
 * in `packages/server/src/registry/ports.ts`; no central registry edit belongs in this part.
 */
export interface A0Runtime {
  readonly registrations: readonly PortRegistration[];
  /** The chat's command session for the A1 gateway, from its chat host. */
  commandSessionFor(threadId: ThreadId): CommandSession | undefined;
  sessionFileOf(threadId: ThreadId): SessionFilePath | undefined;
  /**
   * The views each connection holds on the chats this runtime runs. A delete of a chat counts them; omp's exit takes the
   * views of a chat with it, since its entry goes.
   */
  readonly views: {
    viewsOf(threadId: ThreadId, connectionId: string): number;
    watcherCount(threadId: ThreadId, leaveOut?: (connectionId: string) => boolean): number;
    releaseViews(threadId: ThreadId, connectionId: string): Promise<void>;
    /** Gives the connection back the views a delete's stop took, joined to the chat's running omp (see the rpc runtime). */
    restoreViews(threadId: ThreadId, connectionId: string, count: number): void;
    /** Until the names being given to the chat are in: each may hold a view of its own. */
    naming(threadId: ThreadId): Promise<void> | undefined;
  };
  /** Takes over a chat whose host an earlier server left running (D2), as this server starts (see the chat runtime). */
  adopt(
    process: OmpProcess,
    hello: ChatHostHello,
    options: { readonly restartWhenSettled: boolean },
  ): void;
  /** Notes a chat whose host, on another protocol, was asked to hand it back (D2). */
  handingBack(threadId: ThreadId): void;
  /** Goes on with the chats whose waiting messages outlived their omp, once those still running are taken over. */
  goOnWithWaiting(): Promise<void>;
  /** The chat was deleted, with what waited in it. */
  forgetWaiting(threadId: ThreadId): void;
  /** The first message this server gave a chat it holds open. */
  firstPromptOf(threadId: ThreadId): string | undefined;
  /** The chats the app continues after a usage limit, for the chat list (#2781; see the chat runtime). */
  readonly continuing: {
    continuingIn(
      folder: string,
    ): readonly { readonly id: ThreadId; readonly continuesAt: number }[];
    onContinueChange(
      listener: (
        threadId: ThreadId,
        folder: string | undefined,
        continuesAt: number | null,
      ) => void,
    ): () => void;
  };
  /** The chats marked to pause at their usage limit, for the chat list (#2781 part 3; see the chat runtime). */
  readonly usagePauses: {
    usagePausesIn(folder: string): readonly {
      readonly id: ThreadId;
      readonly percent: number;
      readonly hold: UsagePauseHold | null;
    }[];
    onUsagePauseChange(
      listener: (
        threadId: ThreadId,
        folder: string,
        percent: number | null,
        hold: UsagePauseHold | null,
      ) => void,
    ): () => void;
    /** Whether a mark or a budget is set for the chat. */
    isSetFor(threadId: ThreadId): boolean;
  };
  /**
   * Whether a chat waits for an answer from you, and each change, for the running list (D1; see the chat runtime); and
   * omp's questions that wait in each chat, for the dashboard's questions (D7).
   */
  readonly waiting: {
    waitingFor(threadId: ThreadId): boolean;
    asks(): readonly WaitingAsks[];
    onWaitingChange(listener: () => void): () => void;
  };
  /** Questions of the app's own about a chat, and what its agent does now (see the chat runtime). */
  readonly own: {
    ask(
      threadId: ThreadId,
      dialog: ApproveDialog,
    ): { readonly answer: Promise<ApproveAnswer | null>; withdraw(): void } | undefined;
    doing(threadId: ThreadId): string | null;
    olderPrograms(): boolean;
  };
  /** Whether the chat is the app's own, for a sign-in from Settings (`OpenThreadArgs.apart`): no list shows it. */
  isApart(threadId: ThreadId): boolean;
  /** Whether somebody signs in to a provider in the chat now. */
  signsIn(threadId: ThreadId): boolean;
  /** Ends a chat's turn as Esc does, for the running list's Stop (D1; the chat runtime's `abort` request). */
  abortTurn(threadId: ThreadId, call: PortHandlerContext): Promise<unknown>;
  /** The app does not go on with a stopped chat by itself any more ("Don't continue", and the running list's Stop). */
  cancelContinue(threadId: ThreadId): void;
  /** A read from a running chat's host for the status hub; undefined when the chat runs no host here. */
  hostRead<M extends ChatHostMethod>(
    threadId: ThreadId,
    method: M,
    params: ChatHostMethodMap[M]["params"],
  ): Promise<ChatHostMethodMap[M]["result"] | undefined>;
  /** The chats an agent's jobs run in (see the chat runtime): whether one is done, its name, its end. */
  readonly jobChats: {
    settled(threadId: ThreadId): Promise<boolean>;
    name(threadId: ThreadId, name: string): Promise<void>;
    stopTurn(threadId: ThreadId): Promise<void>;
    pauseAt(threadId: ThreadId, percent: number): Promise<void>;
  };
  /** What it takes to go on with a chat in another one (`go-on/`; see the chat runtime). */
  readonly goOn: {
    sumUp(threadId: ThreadId): Promise<SummedUpForAnother>;
    takeWaiting(
      threadId: ThreadId,
      goes: (text: string) => boolean,
    ): Promise<readonly QueuedMessage[]>;
    tell(threadId: ThreadId): void;
  };
  /** Tells each chat at work what waits for it (`A0PortContext.toTell`). */
  tellAtWork(): void;
  /** A chat became a persistent agent, or a normal chat again. */
  persistentChanged(threadId: ThreadId): void;
  /** Queued tasks' messages (#14; see the chat runtime): sent when the chat is free, and each chat settling after a turn. */
  readonly tasks: {
    /**
     * With `steer`, a chat in a turn takes the message at its next step instead of answering `busy`. A chat takes one sent
     * again under its `sendId` once; one that stands in the chat with these words `since` then (epoch ms) is not said
     * again by the next server either.
     */
    deliver(
      target: TaskTarget,
      text: string,
      options?: {
        readonly steer?: boolean;
        readonly images?: readonly ChatHostImage[];
        readonly sendId?: string;
        readonly since?: number;
      },
    ): Promise<TaskDelivery>;
    /** When the 5-hour window of the chat's provider next resets, by the last usage reading; null: not known. */
    resetOf(threadId: ThreadId): Promise<number | null>;
    onTurnEnd(listener: (threadId: ThreadId) => void): () => void;
    /** Whether an omp update holds every chat now: a new one would not take its message. */
    held(): Promise<boolean>;
  };
  /**
   * Ends the runtime as the server stops: the new chats kept ready stop with their hosts, since they hold no chat a later
   * server could resume, and every chat's host is let go to the next server (D2).
   */
  dispose(): Promise<void>;
}

/** The chat session port on the chat hosts (SDK plan H5.3, the app's runtime since H5.4a) and AppPort. */
export function createA0Runtime(context: A0PortContext): A0Runtime {
  const chat = createChatSessionPortRuntime(context);
  // The server's own folder has a new chat ready from the start, not only once a page shows a folder (#2768): a page
  // that opens a new chat as it starts, as the phone app does after the system reloads it, would wait for omp to start.
  chat.runtime.prepareNew({ folderPath: context.serverInfo.launchFolder });
  return {
    registrations: [
      {
        port: chat.port,
        handlers: chat.runtime.handlers,
        context: chat.runtime,
        onConnectionClosed: (connectionId) => chat.runtime.releaseConnection(connectionId),
        shapeEvent: (connectionId, stream, payload, wants) =>
          chat.runtime.shapeEvent(connectionId, stream, payload, wants),
      },
      createAppPortRegistration(context),
    ],
    commandSessionFor: (threadId) => chat.runtime.commandSessionFor(threadId),
    sessionFileOf: (threadId) => chat.runtime.sessionFileOf(threadId),
    views: {
      viewsOf: (threadId, connectionId) => chat.runtime.viewsOf(threadId, connectionId),
      watcherCount: (threadId, leaveOut) => chat.runtime.watcherCount(threadId, leaveOut),
      releaseViews: (threadId, connectionId) => chat.runtime.releaseViews(threadId, connectionId),
      restoreViews: (threadId, connectionId, count) =>
        chat.runtime.restoreViews(threadId, connectionId, count),
      naming: (threadId) => chat.runtime.naming(threadId),
    },
    adopt: (process, hello, options) => chat.runtime.adopt(process, hello, options),
    handingBack: (threadId) => chat.runtime.handingBack(threadId),
    goOnWithWaiting: () => chat.runtime.goOnWithWaiting(),
    forgetWaiting: (threadId) => chat.runtime.forgetWaiting(threadId),
    firstPromptOf: (threadId) => chat.runtime.firstPromptOf(threadId),
    continuing: chat.runtime.continuing,
    usagePauses: chat.runtime.usagePauses,
    waiting: chat.runtime.waiting,
    own: chat.runtime.own,
    isApart: (threadId) => chat.runtime.isApart(threadId),
    signsIn: (threadId) => chat.runtime.signsIn(threadId),
    abortTurn: (threadId, call) =>
      chat.runtime.request({ threadId, method: "abort", params: {} }, call),
    cancelContinue: (threadId) => {
      chat.runtime.cancelContinue({ threadId });
    },
    hostRead: (threadId, method, params) => chat.runtime.hostRead(threadId, method, params),
    jobChats: chat.runtime.jobChats,
    goOn: chat.runtime.goOn,
    tellAtWork: () => chat.runtime.tellAtWork(),
    persistentChanged: (threadId) => chat.runtime.persistentChanged(threadId),
    tasks: {
      deliver: (target, text, options) => chat.runtime.deliverTask(target, text, options),
      resetOf: (threadId) => chat.runtime.taskResetOf(threadId),
      onTurnEnd: (listener) => chat.runtime.onTurnEnd(listener),
      held: async () => (await chat.runtime.updateHold()).held,
    },
    dispose: () => chat.runtime.dispose(),
  };
}

export type { A0PortContext, ChatSessionPortRegistration, ThreadBootstrap };
