import {
  asSentence,
  expandMentions,
  type SentFile,
  splitAttached,
  type TaskWhen,
  withChatsNamed,
} from "@omp-app/contracts";
import type {
  ChatHostImage,
  ChatHostState,
  GoalAnswer,
  PlanModeStatus,
} from "@omp-app/contracts/chat-host";
import { cn } from "cn";
import { LoaderCircle, Square } from "lucide-react";
import {
  type KeyboardEvent,
  memo,
  type ReactNode,
  use,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AgentsPill } from "../agents/AgentsPill";
import { btwQuestion } from "../btw/btw";
import { GoalChip } from "../goal/GoalChip";
import { useHere } from "../here";
import { EmbedContextChip } from "../lite/EmbedContextChip";
import { LiteContext } from "../lite/LiteContext";
import { showPanel } from "../panels/panel-state";
import { AsksPill } from "../panels/workbench/AnswerQuestions";
import { toAnswerOf, useAsksIn } from "../panels/workbench/chatAsks";
import { type Asks, RoundDialog } from "../panels/workbench/RoundDialog";
import { TakenBack } from "../perf/sends";
import { usePhone } from "../phone";
import { PlanChip } from "../plan/PlanChip";
import { TodoPill } from "../todos/TodoPill";
import { asAttachedFile } from "./attachedFiles";
import { asAttachment } from "./attachments";
import { backToBox } from "./backToBox";
import type { ComposerRestore } from "./ChatPane";
import { caretOnEdgeRow } from "./caretRow";
import type { ChatController } from "./controller";
import { ExtensionWidgets } from "./ExtensionWidgets";
import type { Lacks } from "./harness";
import { renumberImageMarkers } from "./imageMarkers";
import { MessageBox, SendKey } from "./MessageBox";
import { ModelPicker, QuickModels } from "./ModelPicker";
import { shortenMentions, typedOf } from "./mentionLabels";
import { NewChatChoices } from "./NewChatChoices";
import { PausedRow } from "./PausedRow";
import { afterPause } from "./pauseText";
import { PHONE_BOX_KEY } from "./phoneBoxKey";
import { QueuedMessages } from "./QueuedMessages";
import { RoleTrack } from "./RoleTrack";
import { afterSend, withRestored } from "./restored";
import { SendLater } from "./SendLater";
import { type Browsing, stepThroughSent } from "./sentBefore";
import type {
  ChatActivity,
  ChatModel,
  ChatQueue,
  ChatSnapshot,
  ExtensionWidget,
  SentMessage,
  RoleTrack as Track,
} from "./store";
import { COMPACTING } from "./store";
import { ThinkingMenu } from "./ThinkingMenu";
import { lastQueued, useTakeBack } from "./takeBack";
import { shellRun } from "./triggers";
import { holdReason } from "./usagePause";
import { type Outgoing, type SendMode, useMessageBox } from "./useMessageBox";
import { WorkingRow, WorkingRowSpace } from "./WorkingRow";

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** What the palette, the lite view's suggestions and the page can do with a chat's message box. */
export interface ComposerHandle {
  /** Puts text at the caret (over a selection), then the caret after it. */
  readonly insert: (text: string) => void;
  /**
   * A suggestion picked (the lite view's empty chat, #2845): with nothing in the box it is sent as the message, as Enter
   * sends it (a chat still opening sends it once open); with something typed it goes in at the caret, and what was
   * typed stays.
   */
  readonly suggest: (text: string) => void;
  /** Whether it holds words, pictures or files of a message not sent. */
  readonly holds: () => boolean;
}

/**
 * A chat's message box (`MessageBox`, as every box of the app) with what only a chat has: Enter sends; while omp works, Enter steers and Ctrl+Enter queues a follow-up; Shift+Enter or
 * Alt+Enter adds a line; Esc closes a menu, denies a waiting approval or resumes a paused chat (it never stops omp), and
 * Alt+Up takes a queued message back into the box. `/` at the start lists omp's
 * commands and `@` lists the folder's files; `!` and `$` run bash and Python (doubled, out of the model's context).
 * Files pasted, dropped or picked with the paperclip go with the next message: pictures to the model, any other file
 * uploaded to the chat's own folder and named in the message (#2830). The text is kept as it is typed (`drafts.ts`), and
 * only the text that was sent leaves the box. On a phone, and on a tablet while its on-screen keyboard is up, the return
 * key adds a line, and the button sends (or, while omp
 * works, queues what is typed); ＋ holds the box's settings (`PlusMenu`) and ⚡ beside Send the quick prompts
 * (`QuickPromptsKey`). Nothing comes up between the box and the phone's keyboard: the keyboard has `/`, `@` and `!`.
 */
export const Composer = memo(function Composer({
  controller,
  asksKind,
  asksProgram,
  lacks,
  working,
  pausedAt,
  held,
  starting,
  live,
  closed,
  model,
  role,
  roles,
  roleTrack,
  onRoleTrackDone,
  thinkingLevel,
  queue,
  going,
  stopping,
  activity,
  modelPickerOpen,
  onModelPickerOpenChange,
  restore,
  history,
  approval,
  onHandle,
  agentsRunning,
  agentsTotal,
  onOpenAgents,
  todos,
  planMode,
  goal,
  widgets,
}: {
  readonly controller: ChatController;
  /** A new chat with nothing said in it: what it begins as is chosen here (`NewChatChoices`). */
  readonly asksKind: boolean;
  /** One on a server with more programs than omp: which it runs on is chosen there too. */
  readonly asksProgram: boolean;
  /** What the chat's program cannot do of what the box offers. */
  readonly lacks: Lacks;
  readonly working: boolean;
  /** When the chat's pause began (omp's `/pause`); null while it runs. */
  readonly pausedAt: number | null;
  /** Messages sent while the chat is paused, which omp shows once it goes on. */
  readonly held: readonly string[];
  /** The chat takes nothing but plain messages yet: a new one whose omp still starts (`takesEarly`). */
  readonly starting: boolean;
  /** The chat's events come in. Said by the model's name, and on the box (`data-live`): a box that changed with it moved
   * under the hand. */
  readonly live: boolean;
  /** The chat could not be opened: the box says so, and nothing typed waits to be sent. */
  readonly closed: boolean;
  readonly model: ChatModel | null;
  /** The role whose model the chat runs (omp's `smol`, `slow`, …); the chip names it, `default` aside. */
  readonly role: string | null;
  /** The roles Ctrl+P switches between, each with its model: the model menu lists them. */
  readonly roles: ChatSnapshot["roles"];
  /** After Ctrl+P, the roles in their order for a moment; `onRoleTrackDone` ends it. */
  readonly roleTrack: Track | null;
  readonly onRoleTrackDone: (id: number) => void;
  readonly thinkingLevel: string | null;
  readonly queue: ChatQueue;
  readonly going: ChatSnapshot["going"];
  readonly stopping: boolean;
  readonly activity: ChatActivity | null;
  readonly modelPickerOpen: boolean;
  readonly onModelPickerOpenChange: (open: boolean) => void;
  /** A message Edit brought back: its text goes in front of what the box holds, its images join the box's. */
  readonly restore: ComposerRestore | null;
  /** What was sent in this chat, oldest first, for Up and Down. */
  readonly history: readonly string[];
  /** The approval omp waits on, if any: Ctrl+Enter approves it once and Esc denies it. */
  readonly approval: string | null;
  /** Receives the box's handle, and null once the box is gone. */
  readonly onHandle?: ((handle: ComposerHandle | null) => void) | undefined;
  /** The chat's subagents: how many run, of how many; a pill above the box opens the first of them. */
  readonly agentsRunning: number;
  readonly agentsTotal: number;
  readonly onOpenAgents: () => void;
  /** omp's todo list for the chat, phase by phase; a pill above the box shows it. */
  readonly todos: ChatHostState["todoPhases"];
  /** omp's plan mode (a chip turns it on and off) and the chat's goal (a chip shows it). */
  readonly planMode: PlanModeStatus | null;
  readonly goal: GoalAnswer["goal"];
  /** The lines extensions show beside the box (omp's widgets, #2842), above or below it. */
  readonly widgets: readonly ExtensionWidget[];
}): ReactNode {
  const [text, setText] = useState("");
  const { draft } = controller;
  const { links } = draft;
  const shellOf = (value: string) => shellRun(value, lacks);
  // The kept text comes back when the chat opens, unless something was typed first. From then on, a text another window
  // saved, sent or cleared shows here while this box still shows what the draft held.
  useLayoutEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    const take = (before: string, next: string): void =>
      setText((now) => (now === before ? next : now));
    // This device's copy at once, then the app's in its place once it answers, if that is another one.
    let shown = "";
    const show = (next: string): void => {
      if (!active) return;
      take(shown, next);
      shown = next;
    };
    // What it holds already, before the box is painted: the text of a chat shown again, or opened afresh as it was
    // written in.
    show(draft.shown);
    const gone = draft.showIn(setText);
    void draft.load(show).then((kept) => {
      if (!active) return;
      show(kept);
      stop = draft.follow(take);
    });
    const pageShown = (): void => {
      if (document.visibilityState === "visible") draft.keepAgain();
    };
    const pageGoes = (): void => draft.noteLeft();
    document.addEventListener("visibilitychange", pageShown);
    window.addEventListener("pagehide", pageGoes);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", pageShown);
      window.removeEventListener("pagehide", pageGoes);
      gone();
      stop?.();
    };
  }, [draft]);
  const here = useHere();
  const box = useMessageBox({
    client: controller.client,
    text,
    onText: (next) => draft.change(next),
    links,
    kept: () => draft.shown,
    keptAs: controller,
    names: () => controller.boxNames,
    folder: () => controller.localFolder(),
    closed,
    starting,
    // A message goes at once, also into a chat that still starts (`ChatController.send`); what omp or the app takes as a
    // command waits in the box.
    takesEarly: (value) => !value.startsWith("/") && shellOf(value) === null,
    onSend: (out, mode) => submit(out, mode),
  });
  const { text: words, files, setProblem } = box;
  const { insert } = words;
  /** The messages of this box still on their way; the box itself is yours again, for the next one too. */
  const [onTheirWay, setOnTheirWay] = useState(0);
  const countSends = (by: 1 | -1): void => setOnTheirWay((count) => count + by);
  const sending = onTheirWay > 0;
  /** A side question on its way: its words stay in the box until it is taken. */
  const [asking, setAsking] = useState(false);
  const phone = usePhone();
  /** The lite view's choices (#2845): the framing app's placeholder; null in the full app. */
  const lite = use(LiteContext);
  /** What the chat's Workbench asks. The lite view has a card of its own for that (`LiteQuestions`). */
  const asked = toAnswerOf(
    useAsksIn(controller.client, lite === null ? () => controller.threadId : "none"),
  );
  const [asks, setAsks] = useState<Asks | null>(null);
  const pane = useId();
  // On a phone the model chip is in the ＋ sheet: what opens the model menu (a failed request's "Switch model") opens
  // the sheet too, so the menu has its chip.
  const { setPlusOpen } = box;
  useEffect(() => {
    if (phone && modelPickerOpen) setPlusOpen(true);
  }, [phone, modelPickerOpen, setPlusOpen]);
  // Paused by its usage pause (#2781 part 3): the paused row says at which limit and when the chat goes on.
  const pauseReason = useSyncExternalStore(controller.store.subscribe, () => {
    const usagePause = controller.store.getSnapshot().usagePause;
    return usagePause?.hold == null ? undefined : holdReason(usagePause.percent, usagePause.hold);
  });
  const shell = shellOf(text);
  const browsing = useRef<Browsing | null>(null);
  const holds = (): boolean => {
    const { pictures, files: held, reading } = files.now();
    return words.now().trim() !== "" || reading || pictures.length > 0 || held.length > 0;
  };
  /** What the handle does, as the box is now. */
  const does = useRef<Pick<ComposerHandle, "suggest" | "holds">>({ suggest: () => {}, holds });
  useEffect(() => {
    if (onHandle === undefined) return;
    onHandle({
      insert,
      suggest: (suggestion) => does.current.suggest(suggestion),
      holds: () => does.current.holds(),
    });
    return () => onHandle(null);
  }, [onHandle, insert]);
  // Text asked into this chat from elsewhere (the Files panel's Mention in chat) goes in at the caret, as `@` does.
  useEffect(() => controller.onInsertText(insert), [controller, insert]);

  /**
   * Messages that came back to the box (Edit, Stop's queue, a queued message taken back, a message Stop dropped): their
   * text joins what the box holds, and their pictures and files come back as attachments, not as text; the files are in
   * the chat's folder, and nothing is uploaded again.
   */
  const restoreMessages = (
    messages: readonly { readonly text: string; readonly images?: readonly ChatHostImage[] }[],
  ): void => {
    if (!here()) {
      backToBox(controller, messages);
      return;
    }
    // What was open in the app that embeds the panel goes again with the next message: only what was typed comes back.
    // Each message numbered its markers against its own pictures; in the box they follow where each picture lands
    // (after the box's own, or where the box holds the same picture already).
    const pictures = [...files.now().pictures];
    const texts: string[] = [];
    const named: SentFile[] = [];
    for (const message of messages) {
      const part = splitAttached(typedOf(message.text));
      const places = (message.images ?? []).map((image) => {
        const at = pictures.findIndex((attachment) => attachment.image.data === image.data);
        if (at >= 0) return at + 1;
        pictures.push(asAttachment(image, pictures.length));
        return pictures.length;
      });
      texts.push(renumberImageMarkers(part.text, (n) => places[n - 1] ?? n));
      named.push(...part.files);
    }
    // omp gives them back as they were sent, with a mention's link: so is the box's text held against them, and each link
    // shows as its label again.
    const held = expandMentions(words.now(), links);
    words.change(shortenMentions(withRestored(texts, held), 0, links).text);
    files.change((held) => {
      const there = new Set(held.files.map((file) => file.name));
      const fresh = named.filter((file) => !there.has(file.name));
      if (pictures.length === held.pictures.length && fresh.length === 0) return held;
      return {
        pictures,
        files: [...held.files, ...fresh.map(asAttachedFile)],
      };
    });
  };

  /**
   * The keys into this box for a message that came back to it, unless they are in a dialog or another box by now: the
   * message takes seconds to come over a slow line.
   */
  const takeKeys = (): void => {
    const elsewhere = document.activeElement?.closest(
      "[role=dialog], input, textarea, [contenteditable=true]",
    );
    if (elsewhere === null || elsewhere === undefined || elsewhere === words.field.current)
      words.field.current?.focus();
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: an edited message is put in once, when Edit brings it
  useEffect(() => {
    if (restore === null) return;
    restoreMessages([restore]);
    takeKeys();
  }, [restore]);

  /**
   * Just queued while omp works: for a moment the button stays Queue (unpressable, the box being empty), so a second
   * tap does not land on the Stop that takes its place and end omp's reply.
   */
  const [justQueued, setJustQueued] = useState(false);
  /** The message sent last went into a reply under way. */
  const [wentIn, setWentIn] = useState(false);
  useEffect(() => {
    if (!justQueued) return;
    const timer = setTimeout(() => setJustQueued(false), 800);
    return () => clearTimeout(timer);
  }, [justQueued]);

  const pause = (): void => {
    setProblem(null);
    controller
      .pause()
      .catch((failure: unknown) =>
        setProblem(`Could not pause the chat. ${asSentence(errorText(failure))}`),
      );
  };
  const resume = (): void => {
    setProblem(null);
    controller
      .resume()
      .catch((failure: unknown) =>
        setProblem(`Could not resume the chat. ${asSentence(errorText(failure))}`),
      );
  };

  /** What was asked or queued leaves the box; anything typed since stays. */
  const leaves = (sent: string): void => words.change(afterSend(words.now(), sent));
  const submit = (out: Outgoing, mode: SendMode): void => {
    if (working) setJustQueued(true);
    setWentIn(working);
    // omp's `/btw`: a side question, answered beside the chat in the Side questions panel; `/btw` alone opens it.
    const aside = lacks.has("asides") ? null : btwQuestion(out.text);
    if (aside !== null) {
      if (aside === "") {
        words.change("");
        controller.btw.reveal();
        showPanel("btw");
        return;
      }
      if (asking) return;
      setAsking(true);
      setProblem(null);
      controller.btw
        .ask(controller.sendBtw, aside)
        .then((record) => {
          leaves(out.typed);
          controller.btw.reveal(record?.id);
          showPanel("btw");
        })
        .catch((failure: unknown) =>
          setProblem(`Could not ask the question. ${asSentence(errorText(failure))}`),
        )
        .finally(() => setAsking(false));
      return;
    }
    // omp's `/pause`, caught here, so a chat that works does not get it as a steer.
    const rest = afterPause(out.typed);
    if (rest !== null) {
      words.change(rest);
      pause();
      return;
    }
    const run = shellOf(out.text);
    if (run !== null && run.input === "") return;
    countSends(1);
    setProblem(null);
    out.take(run !== null);
    (run === null
      ? controller.send(
          withChatsNamed(out.message),
          mode,
          out.pictures.map((picture) => picture.image),
        )
      : controller.runShell(run)
    )
      .catch((failure: unknown) => {
        out.back();
        if (failure instanceof TakenBack) return;
        const why = `Could not send the message. ${asSentence(errorText(failure))}`;
        if (here()) setProblem(why);
        else controller.store.toast(why, "error");
      })
      .finally(() => countSends(-1));
  };
  /** Send later (#14): the typed message becomes a task for this chat; only what was queued leaves the box. */
  const queueLater = async (when: TaskWhen): Promise<void> => {
    const sent = words.now();
    const value = expandMentions(sent.trim(), links);
    if (value === "") return;
    await controller.queueTask(value, when);
    leaves(sent);
  };
  does.current = {
    holds,
    suggest: (suggestion) => {
      if (holds()) {
        insert(suggestion);
        return;
      }
      words.change(suggestion);
      box.send("auto");
    },
  };

  // Only the Stop button stops a reply: Esc no longer does, as a stray Esc (in a side panel's box, say) stopped chats.
  const stop = (): void => {
    controller
      .stop()
      .then((restored) => {
        if (restored.length > 0) restoreMessages(restored);
      })
      .catch((failure: unknown) =>
        setProblem(`Could not stop the chat. ${asSentence(errorText(failure))}`),
      );
  };

  const takeBack = useTakeBack(queue, going, (message, queueName) => {
    controller
      .takeQueued(message, queueName)
      .then((taken) => {
        if (taken === null) return;
        restoreMessages([taken]);
        takeKeys();
      })
      .catch((failure: unknown) =>
        setProblem(`Could not edit the queued message. ${asSentence(errorText(failure))}`),
      );
  });

  // A message whose turn never started because Stop came first comes back to the box, as Stop's queue does.
  const sendDroppedRef = useRef<(sent: SentMessage) => void>(() => undefined);
  sendDroppedRef.current = (sent) => restoreMessages([sent]);
  useEffect(
    () => controller.store.onSendDropped((sent) => sendDroppedRef.current(sent)),
    [controller],
  );

  /**
   * Up on the first row the box draws goes back through what was sent, Down on the last row forward, back to what was
   * typed. A long line wraps over several rows: the arrows move through them first.
   */
  const browse = (step: 1 | -1, area: HTMLTextAreaElement): boolean => {
    const value = words.now();
    if (area.selectionStart !== area.selectionEnd) return false;
    if (!caretOnEdgeRow(area, step < 0 ? "first" : "last")) return false;
    const next = stepThroughSent(history, browsing.current, value, step, links);
    if (next === null) return false;
    browsing.current = next.at;
    if (next.value === value) return true;
    words.change(next.value);
    requestAnimationFrame(() => {
      const end = words.now().length;
      words.field.current?.setSelectionRange(end, end);
    });
    return true;
  };

  const answerApproval = (id: string, answer: "once" | "deny"): void => {
    controller
      .answer(id, answer)
      .catch((failure: unknown) =>
        setProblem(`Could not send the message. ${asSentence(errorText(failure))}`),
      );
  };

  /** The chat's own keys, after the menu's and before Enter: true for a press they took. */
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    const act = (run: () => void): true => {
      event.preventDefault();
      run();
      return true;
    };
    const modified = event.ctrlKey || event.metaKey;
    // An approval waits: Ctrl+Enter approves it once, Esc denies it.
    if (approval !== null && event.key === "Enter" && modified && !event.shiftKey)
      return act(() => answerApproval(approval, "once"));
    if (approval !== null && event.key === "Escape")
      return act(() => answerApproval(approval, "deny"));
    // Paused: Esc, Enter or Space in an empty box resume, as on omp's pause screen.
    const resumes = event.key === "Escape" || event.key === "Enter" || event.key === " ";
    if (pausedAt !== null && resumes && words.now() === "" && !modified && !event.altKey)
      return act(resume);
    if (
      event.key === "Tab" &&
      event.shiftKey &&
      !modified &&
      !event.altKey &&
      !lacks.has("thinking")
    )
      return act(() =>
        controller
          .cycleThinking()
          .catch((failure: unknown) =>
            setProblem(`Could not change the thinking level. ${asSentence(errorText(failure))}`),
          ),
      );
    if (event.altKey && !modified && !event.shiftKey) {
      if (event.code === "KeyP") return act(() => onModelPickerOpenChange(true));
      // omp's own `/retry`: the last failed turn, again.
      if (event.code === "KeyR" && !working)
        return act(() =>
          controller
            .send("/retry")
            .catch((failure: unknown) =>
              setProblem(`Could not send the message. ${asSentence(errorText(failure))}`),
            ),
        );
      if (event.key === "ArrowUp")
        return act(() => {
          const last = lastQueued(queue, going);
          if (last !== null) takeBack(last.message, last.queue);
        });
    }
    if (
      (event.key === "ArrowUp" || event.key === "ArrowDown") &&
      !modified &&
      !event.altKey &&
      !event.shiftKey &&
      browse(event.key === "ArrowUp" ? -1 : 1, event.currentTarget)
    )
      return act(() => undefined);
    return false;
  };

  /** The box's settings: on a desktop under the text, on a phone in the ＋ sheet (`PlusMenu`). */
  const switchFailed = (failure: unknown): void =>
    setProblem(`Could not switch the model. ${asSentence(errorText(failure))}`);
  const settings = (
    <>
      {phone && (
        <QuickModels
          controller={controller}
          model={model}
          onPicked={() => setPlusOpen(false)}
          onError={switchFailed}
        />
      )}
      <ModelPicker
        controller={controller}
        model={model}
        known={live || closed}
        role={role}
        roles={roles}
        disabled={starting}
        open={modelPickerOpen}
        onOpenChange={onModelPickerOpenChange}
        onError={switchFailed}
      />
      {thinkingLevel !== null && !lacks.has("thinking") && (
        <ThinkingMenu
          controller={controller}
          level={thinkingLevel}
          disabled={starting}
          onError={(failure) =>
            setProblem(`Could not change the thinking level. ${asSentence(errorText(failure))}`)
          }
        />
      )}
      <PlanChip
        controller={controller}
        status={planMode}
        disabled={starting}
        onError={(failure) =>
          setProblem(`Could not change plan mode. ${asSentence(errorText(failure))}`)
        }
        onlyWhileOn={!phone}
      />
      <GoalChip controller={controller} goal={goal} />
    </>
  );
  /**
   * The framing app's text in the lite view (#2845). On a phone the model and its level are behind ＋: the empty box
   * names them ("Claude Opus 5.5 · high"), on one line beside ⚡ and Send.
   */
  const readyPlaceholder =
    lite?.placeholder ??
    (phone && model !== null
      ? `${model.name.length > 24 ? `${model.name.slice(0, 23)}…` : model.name}${
          thinkingLevel !== null && thinkingLevel !== "off" ? ` · ${thinkingLevel}` : ""
        }`
      : "Write a message");
  /** A message waits as a task (#14) only as words alone, in a chat that is open. */
  const canQueue =
    text.trim().length > 0 &&
    files.pictures.length === 0 &&
    files.files.length === 0 &&
    controller.threadId !== null;
  /** A message is on its way and the box is empty: the button says so. With the next one typed it sends that one. */
  const waiting = sending && !box.typed;
  /**
   * Queue, not Send: omp works, and not for a message of this box that is still on its way. One that goes into the reply
   * leaves the button as it was pressed.
   */
  const queueing = working && (!waiting || wentIn);
  /**
   * The button beside the text, a full-size target on a phone. Send while omp is idle. While omp works: Stop for an
   * empty box, and Queue once something is typed, which hands the message to omp as Enter does (omp takes it in at once
   * or after its current step, by its Interrupt Mode) without ending the reply, so a phone, whose return key adds a
   * line, queues without stopping omp. A message on its way (the box is empty already) keeps the button, turning, until
   * the server has it: Stop shows only then. A summary under way (`activity` without `working`) can be stopped too, also
   * once a message waits for its end.
   */
  const sendOrStop =
    (working || activity !== null) &&
    !box.typed &&
    !justQueued &&
    (!sending || activity?.label === COMPACTING) ? (
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="secondary"
              size={phone ? "icon" : "icon-sm"}
              className={phone ? PHONE_BOX_KEY : "tablet:size-11"}
              aria-label="Stop"
              data-tour="send-button"
              onClick={stop}
            />
          }
        >
          {stopping ? (
            <LoaderCircle className="animate-spin" />
          ) : (
            <Square className="fill-current" />
          )}
        </TooltipTrigger>
        <TooltipContent>{stopping ? "Stopping…" : "Stop"}</TooltipContent>
      </Tooltip>
    ) : (
      <SendKey
        tour
        label={queueing ? "Queue" : "Send"}
        hint={
          waiting
            ? "Sending…"
            : queueing
              ? "Queue (Enter). The agent reads the message without stopping."
              : "Send (Enter)"
        }
        outlined={queueing}
        turning={waiting}
        disabled={closed || !box.typed}
      />
    );
  const hasPills = agentsTotal > 0 || todos.some((phase) => phase.tasks.length > 0);
  const crowded = asked > 0 && agentsTotal > 0;

  /** A quick prompt from the phone's panel, sent at once: a steer while omp works, the next message when it is idle. */
  const sendPrompt = (prompt: string): void => {
    if (closed) return;
    countSends(1);
    setProblem(null);
    controller
      .send(prompt, "auto", [])
      .catch((failure: unknown) =>
        setProblem(`Could not send the message. ${asSentence(errorText(failure))}`),
      )
      .finally(() => countSends(-1));
  };

  return (
    <div className="composer-foot px-4 pt-2 pb-4 max-sm:px-2">
      <div className="relative mx-auto max-w-[720px]">
        {/* On a phone the to-do list and the agents live in the top bar (`PhoneDetailsButton`); what waits for you is above the box on every screen. */}
        {pausedAt !== null ? (
          <PausedRow
            pausedAt={pausedAt}
            held={held}
            {...(pauseReason === undefined ? {} : { reason: pauseReason })}
            onResume={resume}
            resumeKey={!phone}
          />
        ) : activity !== null ? (
          <WorkingRow activity={activity} {...(phone ? {} : { onPause: pause })} />
        ) : asksKind || asksProgram ? (
          <NewChatChoices
            controller={controller}
            phone={phone}
            kind={asksKind}
            program={asksProgram}
          />
        ) : (
          // On a computer the line keeps its room while nothing runs, so the chat does not move when a turn starts or ends.
          !phone && <WorkingRowSpace />
        )}
        {roleTrack !== null && <RoleTrack track={roleTrack} onDone={onRoleTrackDone} />}
        <QueuedMessages
          queue={queue}
          going={going}
          folder={() => controller.localFolder()}
          onTakeBack={takeBack}
        />
        {(asked > 0 || (hasPills && !phone)) && (
          <div className="@container px-1 pb-2">
            {/* First the task's words give way (`TodoPill`), then the pills take a second line: a count stands whole. */}
            <div
              className={cn(
                "flex min-w-0 items-center gap-1.5",
                crowded ? "@max-[25rem]:flex-wrap" : "@max-[21rem]:flex-wrap",
              )}
            >
              <AsksPill count={asked} onOpen={() => setAsks("answer")} />
              {!phone && (
                <>
                  <TodoPill phases={todos} crowded={crowded} />
                  <AgentsPill running={agentsRunning} total={agentsTotal} onOpen={onOpenAgents} />
                </>
              )}
            </div>
          </div>
        )}
        <RoundDialog
          client={controller.client}
          chat={controller.threadId}
          asks={asks}
          onClose={() => setAsks(null)}
        />
        <MessageBox
          box={box}
          place={{ kind: "chat", threadId: controller.threadId, pane }}
          menuOf={controller}
          to={controller.threadId}
          namesChats
          label="Message"
          placeholder={closed ? "Could not open this chat" : readyPlaceholder}
          closed={closed}
          live={live}
          tour
          settings={settings}
          badge={
            shell === null ? null : (
              <span
                data-tour="shell-mode"
                className="min-w-0 truncate rounded-md bg-l2 px-2 py-0.5 font-mono text-xs text-t1"
              >
                {shell.method}
                {shell.excludeFromContext ? " · not in context" : ""}
              </span>
            )
          }
          sendKey={sendOrStop}
          sendLater={
            // On a phone its row of ＋ always stands in its place, and waits for words.
            phone || canQueue || (working && box.typed) ? (
              <SendLater
                client={controller.client}
                provider={model?.provider ?? null}
                phone={phone}
                disabled={closed || !(canQueue || (working && box.typed))}
                working={working}
                tasks={canQueue}
                resets={!lacks.has("limits")}
                onSend={async (when) => {
                  if (when === "reply") box.send("followUp");
                  else await queueLater(when);
                  // The message left the box: the ＋ sheet it was sent from closes with its own.
                  setPlusOpen(false);
                }}
              />
            ) : null
          }
          pause={
            working || pausedAt !== null
              ? { paused: pausedAt !== null, onPress: pausedAt !== null ? resume : pause }
              : undefined
          }
          secret={lacks.has("secrets") ? null : controller.addSecretToggle}
          quick={{ where: "chat", history, onSend: sendPrompt }}
          onKey={onKey}
          above={
            <>
              {lite !== null && <EmbedContextChip />}
              <ExtensionWidgets widgets={widgets} placement="aboveEditor" />
            </>
          }
          below={<ExtensionWidgets widgets={widgets} placement="belowEditor" />}
        />
      </div>
    </div>
  );
});
