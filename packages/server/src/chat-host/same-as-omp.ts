/**
 * Where omp's types meet the app's own (`@omp-app/contracts/chat`): the app takes what omp sends and writes as it is, so
 * each thing it knows has to be what its type says. Types only, but for `known`, which hands them over.
 *
 * An omp release in which a kind or a field the app reads is gone, or is of another type, does not compile here, and so is
 * not installed. One with a new kind of event, entry, message or part, a new field, or a new word in one that is only read
 * does: the app passes over what it does not know.
 */
import type { AgentMessage as OmpMessage } from "@oh-my-pi/pi-agent-core";
import type {
  Effort as OmpEffort,
  Model as OmpModel,
  UserMessage as OmpPrompt,
  AssistantMessage as OmpReply,
  AssistantMessageEvent as OmpReplyEvent,
} from "@oh-my-pi/pi-ai";
import type {
  ExtensionApprovalAnswer,
  ExtensionApprovalPrompt,
} from "@oh-my-pi/pi-coding-agent/extensibility/extensions";
import type { ExtensionAskDialogQuestion } from "@oh-my-pi/pi-coding-agent/modes/view-model/overlays/ask-dialog";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import type { BtwHistoryRecord as OmpBtwHistoryRecord } from "@oh-my-pi/pi-coding-agent/session/btw-history-model";
import type { WireSessionEvent as OmpEvent } from "@oh-my-pi/pi-coding-agent/session/loop-end-wire";
import type { SessionEntry as OmpEntry } from "@oh-my-pi/pi-coding-agent/session/session-entries";
import type {
  SubagentLifecyclePayload as OmpSubagentLifecyclePayload,
  SubagentProgressPayload as OmpSubagentProgressPayload,
} from "@oh-my-pi/pi-coding-agent/task/types";
import type { Goal as OmpGoal } from "@oh-my-pi/pi-coding-agent/tools/details/goal";
import type {
  TodoPhase as OmpTodoPhase,
  TodoStatus as OmpTodoStatus,
} from "@oh-my-pi/pi-coding-agent/tools/details/todo";
import type { ConfiguredThinkingLevel as OmpThinkingLevel } from "@oh-my-pi/pi-coding-agent/utils/render-utils";
import type { INTENT_FIELD as OMP_INTENT_FIELD } from "@oh-my-pi/pi-wire";
import type {
  AssistantContent,
  AssistantMessageEvent,
  BtwHistoryRecord,
  ChatMessage,
  ChatModel,
  ConfiguredThinkingLevel,
  ContextUsage,
  Effort,
  Goal,
  INTENT_FIELD,
  InterruptMode,
  QueueMode,
  QueueSnapshot,
  SessionEntry,
  SessionEvent,
  SessionStats,
  SubagentLifecyclePayload,
  SubagentProgressPayload,
  TodoPhase,
  TodoStatus,
  UserContent,
} from "@omp-app/contracts/chat";
import type { ApprovalPrompt, ApproveAnswer, AskQuestion } from "@omp-app/contracts/chat-host";

// What is compared

type Part = AssistantContent | UserContent;
type OmpPart = Exclude<OmpPrompt["content"], string>[number] | OmpReply["content"][number];

/**
 * omp's `T` with each message, part and piece of a reply in it in the app's own type, and without those the app does not
 * know: they are compared one by one, each on its own.
 */
type Known<T> = T extends OmpMessage & { role: infer Role }
  ? Extract<ChatMessage, { role: Role }>
  : T extends OmpReplyEvent & { type: infer Kind }
    ? Extract<AssistantMessageEvent, { type: Kind }>
    : T extends OmpPart & { type: infer Kind }
      ? Extract<Part, { type: Kind }>
      : T extends readonly (infer Item)[]
        ? Known<Item>[]
        : T;

/** The fields of `App`, however deep, that `Omp` does not have: an optional one that is gone fits all the same. */
type Gone<App, Omp> = App extends object
  ? {
      [Field in keyof App & string]-?: Field extends KeyOf<Omp>
        ? GoneIn<NonNullable<App[Field]>, NonNullable<At<Omp, Field>>>
        : Field;
    }[keyof App & string]
  : never;
type GoneIn<App, Omp> = App extends ChatMessage | Part | AssistantMessageEvent
  ? never
  : App extends readonly (infer Item)[]
    ? GoneIn<Item, Omp extends readonly (infer OmpItem)[] ? OmpItem : never>
    : Gone<App, Omp>;
/** A field of any of a union's types, and what it holds. */
type KeyOf<Union> = Union extends unknown ? keyof Union : never;
type At<Union, Field> = Union extends unknown
  ? Field extends keyof Union
    ? Union[Field]
    : never
  : never;

/** `true` where omp's can be given for the app's; else what is wrong, for the compiler to name. */
type Fits<App, Omp> = [Omp] extends [never]
  ? "omp has none of these"
  : [Gone<App, Omp>] extends [never]
    ? Omp extends App
      ? true
      : { given: Omp; asked: App }
    : { gone: Gone<App, Omp> };

/** Each kind of the app's union, by the field that names it, with omp's own of that kind. */
type EachFits<App, Omp, Name extends keyof App> = {
  [Kind in App[Name] & string]: Fits<
    Fields<Extract<App, Record<Name, Kind>>>,
    KnownFields<Extract<Omp, Record<Name, Kind>>>
  >;
};
type Fields<T> = { [Field in keyof T]: T[Field] };
type KnownFields<T> = { [Field in keyof T]: Known<T[Field]> };

/** The same words on both sides: a list the app sends back stops at a new one, which it would offer and then refuse. */
type SameWords<App extends string, Omp extends string> = [
  Exclude<App, Omp> | Exclude<Omp, App>,
] extends [never]
  ? true
  : { differs: Exclude<App, Omp> | Exclude<Omp, App> };

type All<_Checked extends Record<string, true>> = true;

// The comparison

export type Compared = [
  All<EachFits<Part, OmpPart, "type">>,
  All<EachFits<ChatMessage, OmpMessage, "role">>,
  All<EachFits<AssistantMessageEvent, OmpReplyEvent, "type">>,
  All<EachFits<SessionEvent, OmpEvent, "type">>,
  All<EachFits<SessionEntry, OmpEntry, "type">>,
  // What omp answers and tells beside them.
  All<{
    model: Fits<ChatModel, OmpModel>;
    statistics: Fits<SessionStats, ReturnType<AgentSession["getSessionStats"]>>;
    window: Fits<ContextUsage, NonNullable<ReturnType<AgentSession["getContextUsage"]>>>;
    queue: Fits<QueueSnapshot, ReturnType<AgentSession["getQueuedMessages"]>>;
    goal: Fits<Goal, OmpGoal>;
    todos: Fits<TodoPhase, OmpTodoPhase>;
    sideQuestion: Fits<BtwHistoryRecord, OmpBtwHistoryRecord>;
    subagentStarts: Fits<SubagentLifecyclePayload, OmpSubagentLifecyclePayload>;
    subagentWorks: Fits<SubagentProgressPayload, OmpSubagentProgressPayload>;
    question: Fits<AskQuestion, ExtensionAskDialogQuestion>;
    approval: Fits<ApprovalPrompt, ExtensionApprovalPrompt>;
    intent: Fits<typeof INTENT_FIELD, typeof OMP_INTENT_FIELD>;
  }>,
  // What the app says to omp.
  All<{
    thinkingLevels: SameWords<ConfiguredThinkingLevel, `${OmpThinkingLevel}`>;
    efforts: SameWords<Effort, `${OmpEffort}`>;
    steering: SameWords<QueueMode, AgentSession["steeringMode"]>;
    followUp: SameWords<QueueMode, AgentSession["followUpMode"]>;
    interrupt: SameWords<InterruptMode, AgentSession["interruptMode"]>;
    todoStatuses: SameWords<TodoStatus, OmpTodoStatus>;
    editedTodos: Fits<OmpTodoPhase, TodoPhase>;
    approved: Fits<ExtensionApprovalAnswer, ApproveAnswer>;
  }>,
];

// The door

type MessageEventType = "message_start" | "message_update" | "message_end";

/**
 * What omp sends, as the app's own: the kinds, roles and parts compared above, and those the app does not know, which go
 * out as they are for the apps to pass over. Changes nothing.
 */
export function known(
  event: Exclude<OmpEvent, { type: MessageEventType }>,
): Exclude<SessionEvent, { type: MessageEventType }>;
export function known(message: OmpMessage): ChatMessage;
export function known(piece: OmpReplyEvent): AssistantMessageEvent;
export function known(entries: readonly OmpEntry[]): readonly SessionEntry[];
export function known(sent: unknown): unknown {
  return sent;
}
