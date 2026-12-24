import {
  type SentFile,
  splitAttached,
  splitHostContext,
  type TaskWhen,
  withAttached,
} from "@omp-app/contracts";
import type {
  ChatHostImage,
  ChatHostState,
  GoalAnswer,
  PlanModeStatus,
} from "@omp-app/contracts/chat-host";
import { ArrowUp, FileText, KeyRound, LoaderCircle, Mic, Paperclip, Square, X } from "lucide-react";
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
import {
  desktopBridge,
  readDesktopClipboardFiles,
  readDesktopClipboardPicture,
} from "../desktop/bridge";
import { GoalChip } from "../goal/GoalChip";
import { isImeEnter } from "../keys/ime";
import { KEYS } from "../keys/table";
import { EmbedContextChip } from "../lite/EmbedContextChip";
import { LiteContext } from "../lite/LiteContext";
import { sizeText } from "../panels/files/transfer";
import { showPanel } from "../panels/panel-state";
import { usePhone } from "../phone";
import { PlanChip } from "../plan/PlanChip";
import { AddSecretDialog } from "../secrets/AddSecretDialog";
import { useSidewaysRow } from "../sidewaysRow";
import { TodoPill } from "../todos/TodoPill";
import { matchesHotkey } from "../tour/keys";
import { onScreenKeyboard } from "../viewport";
import { RecentRecordings } from "../voice/RecentRecordings";
import { RecordingBar } from "../voice/RecordingBar";
import { RecordingElsewhere } from "../voice/RecordingElsewhere";
import { useVoiceInput, withSpoken } from "../voice/useVoice";
import { type AttachedFile, MAX_FILE_BYTES, pastesCopiedFiles } from "./attachedFiles";
import { type Attachment, readImages } from "./attachments";
import { marked } from "./boxMarks";
import { keepWhole, snapSelection, tokensIn } from "./boxTokens";
import type { ComposerRestore } from "./ChatPane";
import { ComposerMenu } from "./ComposerMenu";
import { caretOnEdgeRow } from "./caretRow";
import type { ChatController } from "./controller";
import { ExtensionWidgets } from "./ExtensionWidgets";
import { compactImageMarkers, imageMarker, renumberImageMarkers } from "./imageMarkers";
import { keptBoxes } from "./keptBoxes";
import { ModelPicker } from "./ModelPicker";
import { expandMentions, shortenMentions } from "./mentionLabels";
import { PausedRow } from "./PausedRow";
import { PlusMenu } from "./PlusMenu";
import { PHONE_BOX_KEY } from "./phoneBoxKey";
import { QueuedMessages } from "./QueuedMessages";
import { QueueLater } from "./QueueLater";
import { QuickPanel } from "./QuickPanel";
import { QuickPromptsKey } from "./QuickPromptsKey";
import { RoleTrack } from "./RoleTrack";
import { withRestored } from "./restored";
import type {
  ChatActivity,
  ChatModel,
  ChatQueue,
  ChatSnapshot,
  ExtensionWidget,
  SentMessage,
  RoleTrack as Track,
} from "./store";
import { ThinkingMenu } from "./ThinkingMenu";
import { lastQueued, useTakeBack } from "./takeBack";
import { shellRun } from "./triggers";
import { holdReason } from "./usagePause";
import { useComposerMenu } from "./useComposerMenu";
import { WorkingRow, WorkingRowSpace } from "./WorkingRow";

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const MB = 1024 * 1024;

/** Why a file larger than the server takes is not attached. */
const tooLargeText = (name: string, size: number): string =>
  `${name} is not attached: a file can be up to ${MAX_FILE_BYTES / MB} MB, and this one is ${(size / MB).toFixed(1)} MB.`;

/** Puts text at the box's caret as a paste does, so that it can be undone. */
function insertText(box: HTMLTextAreaElement, text: string): boolean {
  box.focus();
  return document.execCommand("insertText", false, text);
}

/** A typed `/pause` (omp's takes no arguments and ignores any). */
const PAUSE_TEXT = /^\/pause(?:\s|$)/;

/** What the palette, and the lite view's suggestions, can do with a pane's message box. */
export interface ComposerHandle {
  /** Puts text at the caret (over a selection), then the caret after it. */
  readonly insert: (text: string) => void;
  /**
   * A suggestion picked (the lite view's empty chat, #2845): with nothing in the box it is sent as the message, as Enter
   * sends it (a chat still opening sends it once open); with something typed it goes in at the caret, and what was
   * typed stays.
   */
  readonly suggest: (text: string) => void;
}

/** An image omp gave back (an edited message's), as the box holds it. */
const asAttachment = (image: ChatHostImage, index: number): Attachment => ({
  id: crypto.randomUUID(),
  name: `image ${index + 1}`,
  bytes: Math.floor((image.data.length * 3) / 4),
  image,
});

/**
 * The message box: Enter sends; while omp works, Enter steers and Ctrl+Enter queues a follow-up; Shift+Enter or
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
  readonly working: boolean;
  /** When the chat's pause began (omp's `/pause`); null while it runs. */
  readonly pausedAt: number | null;
  /** Messages sent while the chat is paused, which omp shows once it goes on. */
  readonly held: readonly string[];
  /** The chat takes nothing but plain messages yet: a new one whose omp still starts (`takesEarly`). */
  readonly starting: boolean;
  /** The chat's events come in. Only said on the box (`data-live`): a box that changed with it moved under the hand. */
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
  /** The chat's subagents: how many run, of how many; a pill above the box opens the Agent Hub. */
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
  const textRef = useRef(text);
  /**
   * What each mention's label in the box stands for (`mentionLabels.ts`): the link the message goes out with. The draft's
   * own, so a text that comes back with it has its links.
   */
  const mentionLinks = controller.draft.links;
  /** The files' mentions the `@` menu put in (`@src/app.ts`): references, kept whole like the labels (`boxTokens.ts`). */
  const fileMentions = useRef(new Set<string>());
  /** The mentions the box holds as references: the extensions' labels and the files' mentions. */
  const knownMentions = (): string[] => [...mentionLinks.keys(), ...fileMentions.current];
  /** Where the caret was before it last moved: an arrow that lands inside a reference goes on past it. */
  const lastCaret = useRef<number | null>(null);
  /** The references drawn behind the text as chips; it scrolls with the box. */
  const marksRef = useRef<HTMLDivElement | null>(null);
  const [caret, setCaret] = useState(0);
  const boxRef = useRef<HTMLTextAreaElement | null>(null);
  /**
   * Puts the caret at `at` in the next frame, once the box shows `shown`. A frame that comes late (a long task while the
   * page loads) finds what was typed since in the box, and leaves the caret where that typing put it.
   */
  const caretLater = (shown: string, at: number, focus: boolean): void => {
    requestAnimationFrame(() => {
      if (textRef.current !== shown) return;
      if (focus) boxRef.current?.focus();
      boxRef.current?.setSelectionRange(at, at);
    });
  };
  const picker = useRef<HTMLInputElement | null>(null);
  /** The row's controls under the box: sideways in a side bar too narrow for them, Send staying at the end. */
  const controlsRow = useSidewaysRow(null);
  /** The messages of this box still on their way; the box itself is yours again, for the next one too. */
  const [onTheirWay, setOnTheirWay] = useState(0);
  const countSends = (by: 1 | -1): void => setOnTheirWay((count) => count + by);
  const sending = onTheirWay > 0;
  /** A side question on its way: its words stay in the box until it is taken. */
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<readonly Attachment[]>([]);
  const attachmentsRef = useRef(attachments);
  /** Files for the next message other than pictures: uploaded to the chat's own folder as they are attached (#2830). */
  const [files, setFiles] = useState<readonly AttachedFile[]>([]);
  const filesRef = useRef(files);
  /** The files picked in this page, by chip: one that did not get up is tried again from here. */
  const picked = useRef(new Map<string, File>());
  /** Pictures being read: a message sent meanwhile waits for them, as for a file on its way up. */
  const [reading, setReading] = useState(0);
  const readingRef = useRef(0);
  const countReads = (by: 1 | -1): void => {
    readingRef.current += by;
    setReading(readingRef.current);
  };
  /** Done once what was kept of the box is in it again (`keptBoxes`); only then is it written. */
  const boxBack = useRef<Promise<void>>(Promise.resolve());
  const boxIsBack = useRef(false);
  /** The uploads still running, by file: taking a file out of the box cancels its upload. */
  const uploads = useRef(new Map<string, AbortController>());
  const [dragging, setDragging] = useState(false);
  /** Whether the phone's quick panel is open, in the keyboard's place. */
  const [panel, setPanel] = useState(false);
  const phone = usePhone();
  /** The lite view's choices (#2845): the framing app's placeholder; null in the full app. */
  const lite = use(LiteContext);
  /** Whether the phone's ＋ sheet is open (`PlusMenu`). */
  const [plusOpen, setPlusOpen] = useState(false);
  /**
   * Voice input (V259): the mic shows while it is on, a transcription server is named and this browser can record. The
   * page has one recording at a time; the box that started it shows the recording bar in its own place.
   */
  const {
    available: voiceAvailable,
    recordingHere,
    start: startVoice,
    ...voice
  } = useVoiceInput(controller.client, {
    kind: "chat",
    threadId: controller.threadId,
    pane: useId(),
  });
  const [recentOpen, setRecentOpen] = useState(false);
  // On a phone the model chip is in the ＋ sheet: what opens the model menu (a failed request's "Switch model") opens
  // the sheet too, so the menu has its chip.
  useEffect(() => {
    if (phone && modelPickerOpen) setPlusOpen(true);
  }, [phone, modelPickerOpen]);
  /**
   * A phone's text on a row of its own, across the box, with ＋, ⚡ and Send on the row under it: once the text needs a
   * second line beside them (where it has some 220 pt), until the box is empty again. Not back to one row when it
   * fits the wider line again, so the box cannot flip back and forth as it reflows.
   */
  const [tall, setTall] = useState(false);
  useLayoutEffect(() => {
    const area = boxRef.current;
    if (!phone || text === "") {
      setTall(false);
      return;
    }
    if (tall || area === null) return;
    const style = getComputedStyle(area);
    const line = Number.parseFloat(style.lineHeight);
    const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
    if (area.scrollHeight - padding > line * 1.5) setTall(true);
  }, [phone, text, tall]);
  // Paused by its usage pause (#2781 part 3): the paused row says at which limit and when the chat goes on.
  const pauseReason = useSyncExternalStore(controller.store.subscribe, () => {
    const usagePause = controller.store.getSnapshot().usagePause;
    return usagePause?.hold == null ? undefined : holdReason(usagePause.percent, usagePause.hold);
  });
  const draft = controller.draft;
  const menu = useComposerMenu(controller, text, caret, mentionLinks);
  const shell = shellRun(text);
  /** Where Up and Down are in the history, and what the box held before; null while not going through it. */
  const browsing = useRef<{ readonly index: number; readonly kept: string } | null>(null);
  const insertRef = useRef<(inserted: string) => void>(() => undefined);
  const suggestRef = useRef<(text: string) => void>(() => undefined);
  insertRef.current = (inserted) => {
    const value = textRef.current;
    const box = boxRef.current;
    const start = box?.selectionStart ?? value.length;
    const end = box?.selectionEnd ?? start;
    const next = value.slice(0, start) + inserted + value.slice(end);
    update(next);
    const after = start + inserted.length;
    setCaret(after);
    caretLater(next, after, true);
  };
  useEffect(() => {
    if (onHandle === undefined) return;
    onHandle({
      insert: (inserted) => insertRef.current(inserted),
      suggest: (text) => suggestRef.current(text),
    });
    return () => onHandle(null);
  }, [onHandle]);
  // Text asked into this chat from elsewhere (the Files panel's Mention in chat) goes in at the caret, as `@` does.
  useEffect(() => controller.onInsertText((inserted) => insertRef.current(inserted)), [controller]);

  const keepBox = (): void => {
    if (!boxIsBack.current) return;
    void keptBoxes().keep(controller.boxNames, {
      pictures: attachmentsRef.current,
      files: filesRef.current,
    });
  };
  const attach = (next: readonly Attachment[]): void => {
    if (next.length === 0 && attachmentsRef.current.length === 0) return;
    attachmentsRef.current = next;
    setAttachments(next);
    keepBox();
  };
  const attachFiles = (next: readonly AttachedFile[]): void => {
    // How far an upload got is not worth a write.
    const kept = (some: readonly AttachedFile[]): string =>
      JSON.stringify(some.map((file) => ({ ...file, progress: file.progress === null })));
    const changed = kept(next) !== kept(filesRef.current);
    filesRef.current = next;
    setFiles(next);
    if (changed) keepBox();
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for the chat, as its box shows
  useEffect(() => {
    let active = true;
    boxBack.current = keptBoxes()
      .load(controller.boxNames)
      .then((box) => {
        if (!active) return;
        boxIsBack.current = true;
        if (box === undefined) return;
        attach([...attachmentsRef.current, ...box.pictures]);
        attachFiles([...filesRef.current, ...box.files]);
      });
    return () => {
      active = false;
    };
  }, [controller]);
  const patchFile = (id: string, patch: Partial<AttachedFile>): void =>
    attachFiles(filesRef.current.map((file) => (file.id === id ? { ...file, ...patch } : file)));

  /** Uploads a file to the chat's folder; its chip shows how far it got, then its size. */
  const upload = (file: File): void => {
    const shown = file.name === "" ? "The pasted file" : file.name;
    if (file.size > MAX_FILE_BYTES) {
      setError(tooLargeText(shown, file.size));
      return;
    }
    const id = crypto.randomUUID();
    picked.current.set(id, file);
    attachFiles([
      ...filesRef.current,
      {
        id,
        name: file.name === "" ? "file" : file.name,
        size: sizeText(file.size),
        progress: 0,
        own: true,
      },
    ]);
    uploadAs(id, file);
  };
  const uploadAs = (id: string, file: File): void => {
    const abort = new AbortController();
    uploads.current.set(id, abort);
    patchFile(id, { progress: 0, failed: undefined });
    controller
      .uploadAttachment(file, {
        // The names of the box's other files, read as this one's name is chosen.
        reserved: () =>
          new Set(filesRef.current.filter((held) => held.id !== id).map((held) => held.name)),
        signal: abort.signal,
        onName: (name) => patchFile(id, { name }),
        onProgress: (sent) => patchFile(id, { progress: file.size === 0 ? 1 : sent / file.size }),
      })
      .then(() => {
        picked.current.delete(id);
        patchFile(id, { progress: null });
      })
      .catch((failure: unknown) => {
        if (abort.signal.aborted) return;
        // A message waiting for its files is not sent without one of them. The chip stays: taken out, the file had to be
        // found and picked again.
        setWaitingToSend(null);
        patchFile(id, { failed: errorText(failure) });
      })
      .finally(() => uploads.current.delete(id));
  };

  /** Takes a file out of the box: an upload stops, and a file this box uploaded leaves the chat's folder too. */
  const removeFile = (file: AttachedFile): void => {
    uploads.current.get(file.id)?.abort();
    picked.current.delete(file.id);
    attachFiles(filesRef.current.filter((held) => held.id !== file.id));
    if (file.own && file.progress === null)
      void controller.removeAttachment(file.name).catch(() => undefined);
  };

  /**
   * Takes pasted, dropped or picked files: pictures go with the message, each named in the text at the caret by its
   * marker (`[Image #N, WxH]`, as omp's terminal names a pasted picture), so it can be pointed at; any other file is
   * uploaded.
   */
  const addFiles = (given: readonly File[]): void => {
    setError(null);
    countReads(1);
    void (async () => {
      await boxBack.current;
      const already = attachmentsRef.current.reduce((sum, { bytes }) => sum + bytes, 0);
      const { added, others } = await readImages(given, already);
      if (added.length > 0) {
        const first = attachmentsRef.current.length + 1;
        attach([...attachmentsRef.current, ...added]);
        const markers = added.map((picture, index) => imageMarker(first + index, picture.size));
        const before = textRef.current.slice(0, boxRef.current?.selectionStart ?? 0);
        insertRef.current(`${before === "" || /\s$/.test(before) ? "" : " "}${markers.join(" ")} `);
      }
      for (const file of others) upload(file);
    })()
      .catch((failure: unknown) => {
        setWaitingToSend(null);
        setError(`Could not read the file: ${errorText(failure)}`);
      })
      .finally(() => countReads(-1));
  };
  /** Takes the `place`th picture out of the box, and its marker out of the text: the later ones move down by one. */
  const removePicture = (place: number): void => {
    attach(attachmentsRef.current.filter((_, index) => index !== place));
    const gone = place + 1;
    update(
      renumberImageMarkers(textRef.current, (n) => (n === gone ? null : n > gone ? n - 1 : n)),
    );
  };
  /** Pictures read from the desktop window's clipboard so far, which names the next one. */
  const windowPastes = useRef(0);
  /**
   * A paste the desktop window's engine left without what was copied (#2833): it gives a copied picture as nothing at
   * all, and the files a file manager copied as nothing or as their paths. The window reads its clipboard: the copied
   * files, else the picture. With neither, the text it gave goes in as the paste would have put it. A desktop app too old
   * to read files reads the picture only.
   */
  const pasteFromWindow = (box: HTMLTextAreaElement, text: string): void => {
    void (async () => {
      let read: Awaited<ReturnType<typeof readDesktopClipboardFiles>> = null;
      try {
        read = await readDesktopClipboardFiles(MAX_FILE_BYTES);
      } catch (failure) {
        if (text !== "") {
          insertText(box, text);
          setError(`Could not paste the copied file: ${errorText(failure)}`);
          return;
        }
      }
      if (read !== null && (read.files.length > 0 || read.tooLarge.length > 0)) {
        if (read.files.length > 0) addFiles(read.files);
        const [large] = read.tooLarge;
        if (large !== undefined) setError(tooLargeText(large.name, large.size));
        return;
      }
      if (text !== "") {
        insertText(box, text);
        return;
      }
      try {
        const file = await readDesktopClipboardPicture(++windowPastes.current);
        if (file !== null) addFiles([file]);
      } catch (failure) {
        setError(`Could not paste the picture: ${errorText(failure)}`);
      }
    })();
  };

  const update = (next: string): void => {
    textRef.current = next;
    setText(next);
    draft.change(next);
    // A sent or emptied box holds no mention: a later one with the same words is typed text.
    if (next === "") fileMentions.current.clear();
  };

  // The kept text comes back when the chat opens, unless something was typed first. From then on, a text another window
  // saved, sent or cleared shows here while this box still shows what the draft held.
  useEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    const take = (before: string, next: string): void => {
      if (textRef.current !== before || next === before) return;
      textRef.current = next;
      setText(next);
    };
    // This device's copy at once, then the app's in its place once it answers, if that is another one.
    let shown = "";
    const show = (next: string): void => {
      if (!active) return;
      take(shown, next);
      shown = next;
    };
    void draft.load(show).then((kept) => {
      if (!active) return;
      show(kept);
      stop = draft.follow(take);
    });
    return () => {
      active = false;
      stop?.();
    };
  }, [draft]);

  /** Files a message names, back in the box as they are in the chat's folder: nothing is uploaded again. */
  const putBackFiles = (named: readonly SentFile[]): void => {
    const held = new Set(filesRef.current.map((file) => file.name));
    const fresh = named.filter((file) => !held.has(file.name));
    if (fresh.length === 0) return;
    attachFiles([
      ...filesRef.current,
      ...fresh.map((file) => ({
        id: crypto.randomUUID(),
        name: file.name,
        size: file.size,
        progress: null,
        own: false,
      })),
    ]);
  };

  /**
   * Messages that came back to the box (Edit, Stop's queue, a queued message taken back, a message Stop dropped): their
   * text joins what the box holds, and their pictures and files come back as attachments, not as text.
   */
  const restoreMessages = (
    messages: readonly { readonly text: string; readonly images?: readonly ChatHostImage[] }[],
  ): void => {
    // What was open in the app that embeds the panel goes again with the next message: only what was typed comes back.
    // Each message numbered its markers against its own pictures; in the box they follow where each picture lands
    // (after the box's own, or where the box holds the same picture already).
    const held = [...attachmentsRef.current];
    const texts: string[] = [];
    const files: SentFile[] = [];
    for (const message of messages) {
      const part = splitAttached(splitHostContext(message.text).text);
      const places = (message.images ?? []).map((image) => {
        const at = held.findIndex((attachment) => attachment.image.data === image.data);
        if (at >= 0) return at + 1;
        held.push(asAttachment(image, held.length));
        return held.length;
      });
      texts.push(renumberImageMarkers(part.text, (n) => places[n - 1] ?? n));
      files.push(...part.files);
    }
    // omp gives them back as they were sent: a mention's link shows as its label again.
    update(shortenMentions(withRestored(texts, textRef.current), 0, mentionLinks).text);
    if (held.length > attachmentsRef.current.length) attach(held);
    putBackFiles(files);
  };

  /**
   * The keys into this box for a message that came back to it, unless they are in a dialog or another box by now: the
   * message takes seconds to come over a slow line.
   */
  const takeKeys = (): void => {
    const elsewhere = document.activeElement?.closest(
      "[role=dialog], input, textarea, [contenteditable=true]",
    );
    if (elsewhere === null || elsewhere === undefined || elsewhere === boxRef.current)
      boxRef.current?.focus();
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: an edited message is put in once, when Edit brings it
  useEffect(() => {
    if (restore === null) return;
    restoreMessages([restore]);
    takeKeys();
  }, [restore]);

  /** Enter pressed on something that waits: a command or a run for the chat's start, a message for its files. */
  const [waitingToSend, setWaitingToSend] = useState<"auto" | "followUp" | null>(null);
  /**
   * Just queued while omp works: for a moment the button stays Queue (unpressable, the box being empty), so a second
   * tap does not land on the Stop that takes its place and end omp's reply.
   */
  const [justQueued, setJustQueued] = useState(false);
  useEffect(() => {
    if (!justQueued) return;
    const timer = setTimeout(() => setJustQueued(false), 800);
    return () => clearTimeout(timer);
  }, [justQueued]);

  const pause = (): void => {
    setError(null);
    controller.pause().catch((failure: unknown) => setError(`Not paused: ${errorText(failure)}`));
  };
  const resume = (): void => {
    setError(null);
    controller.resume().catch((failure: unknown) => setError(`Not resumed: ${errorText(failure)}`));
  };

  const send = (mode: "auto" | "followUp"): void => {
    const sent = textRef.current;
    const held = attachmentsRef.current;
    // Only the pictures the text still names go, numbered 1..K as omp's terminal sends them (a text naming none sends
    // them all).
    const compacted = compactImageMarkers(expandMentions(sent.trim(), mentionLinks), held.length);
    const value = compacted.text;
    const images = compacted.keep.map((place) => held[place] as Attachment);
    const attachedFiles = filesRef.current;
    if (
      value.length === 0 &&
      images.length === 0 &&
      attachedFiles.length === 0 &&
      readingRef.current === 0
    )
      return;
    const missing = attachedFiles.find((file) => file.failed !== undefined);
    if (missing !== undefined) {
      setError(`${missing.name} is not uploaded: ${missing.failed}`);
      return;
    }
    // A message goes at once, also into a chat that still starts (`ChatController.send`); what omp or the app takes as a
    // command, and a message with a picture still being read or a file still uploading, wait in the box.
    const plain = !value.startsWith("/") && shellRun(value) === null;
    if (
      closed ||
      (starting && !plain) ||
      readingRef.current > 0 ||
      attachedFiles.some((file) => file.progress !== null)
    ) {
      if (!closed) setWaitingToSend(mode);
      return;
    }
    setWaitingToSend(null);
    if (working) setJustQueued(true);
    // omp's `/btw`: a side question, answered beside the chat on the Questions panel's Side questions tab; `/btw` alone
    // opens that tab.
    const aside = btwQuestion(value);
    if (aside !== null) {
      if (aside === "") {
        update("");
        controller.btw.reveal();
        showPanel("btw");
        return;
      }
      if (asking) return;
      setAsking(true);
      setError(null);
      controller
        .askBtw(aside)
        .then((record) => {
          // Only what was asked leaves the box; anything typed since stays.
          const now = textRef.current;
          update(
            now === sent ? "" : now.startsWith(sent) ? now.slice(sent.length).trimStart() : now,
          );
          controller.btw.reveal(record.id);
          showPanel("btw");
        })
        .catch((failure: unknown) => setError(`Not asked: ${errorText(failure)}`))
        .finally(() => setAsking(false));
      return;
    }
    // omp's `/pause`, caught here, so a chat that works does not get it as a steer.
    if (PAUSE_TEXT.test(value)) {
      update("");
      pause();
      return;
    }
    const run = shellRun(value);
    if (run !== null && run.input === "") return;
    countSends(1);
    setError(null);
    // The files go as a paragraph after the text that names each by its `local://` address (#2830).
    const message = withAttached(value, attachedFiles);
    // What is sent leaves the box at once: on a slow link the server's answer can take many seconds, and a box still
    // holding the message looked unsent. One that fails comes back, before anything typed or attached since.
    const mentions = [...fileMentions.current];
    const gone = new Set(held.map((attachment) => attachment.id));
    const goneFiles = new Set(attachedFiles.map((file) => file.id));
    update("");
    if (run === null) {
      attach(attachmentsRef.current.filter((attachment) => !gone.has(attachment.id)));
      attachFiles(filesRef.current.filter((file) => !goneFiles.has(file.id)));
    }
    (run === null
      ? controller.send(
          message,
          mode,
          images.map((attachment) => attachment.image),
        )
      : controller.runShell(run)
    )
      .catch((failure: unknown) => {
        // Pictures attached since follow the sent ones, so the markers typed since move along with them.
        const later = attachmentsRef.current.filter((attachment) => !gone.has(attachment.id));
        update(
          withRestored(
            [sent],
            renumberImageMarkers(textRef.current, (n) => n + (run === null ? held.length : 0)),
          ),
        );
        for (const mention of mentions) fileMentions.current.add(mention);
        if (run === null) {
          attach([...held, ...later]);
          attachFiles([
            ...attachedFiles,
            ...filesRef.current.filter((file) => !goneFiles.has(file.id)),
          ]);
        }
        setError(`Not sent: ${errorText(failure)}`);
      })
      .finally(() => countSends(-1));
  };
  /** Queue for later (#14): the typed message becomes a task for this chat; only what was queued leaves the box. */
  const queueLater = async (when: TaskWhen): Promise<void> => {
    const sent = textRef.current;
    const value = expandMentions(sent.trim(), mentionLinks);
    if (value === "") return;
    await controller.queueTask(value, when);
    const now = textRef.current;
    update(now === sent ? "" : now.startsWith(sent) ? now.slice(sent.length).trimStart() : now);
  };
  suggestRef.current = (suggestion) => {
    const typed =
      textRef.current.trim() !== "" ||
      attachmentsRef.current.length > 0 ||
      filesRef.current.length > 0;
    if (typed) {
      insertRef.current(suggestion);
      return;
    }
    update(suggestion);
    send("auto");
  };

  /** A picture still being read or a file still uploading: a message sent meanwhile waits for it. */
  const uploading =
    reading > 0 || files.some((file) => file.progress !== null && file.failed === undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: sends once, when the chat is ready and the files are up
  useEffect(() => {
    if (!starting && !uploading && waitingToSend !== null) send(waitingToSend);
  }, [starting, uploading, waitingToSend]);

  // Only the Stop button stops a reply: Esc no longer does, as a stray Esc (in a side panel's box, say) stopped chats.
  const stop = (): void => {
    controller
      .stop()
      .then((restored) => {
        if (restored.length > 0) restoreMessages(restored);
      })
      .catch((failure: unknown) => setError(`Could not stop: ${errorText(failure)}`));
  };

  const takeBack = useTakeBack(queue, going, (message, queueName) => {
    controller
      .takeQueued(message, queueName)
      .then((taken) => {
        if (taken === null) return;
        restoreMessages([taken]);
        takeKeys();
      })
      .catch((failure: unknown) => setError(`Could not take it back: ${errorText(failure)}`));
  });

  // A message whose turn never started because Stop came first comes back to the box, as Stop's queue does.
  const sendDroppedRef = useRef<(sent: SentMessage) => void>(() => undefined);
  sendDroppedRef.current = (sent) => restoreMessages([sent]);
  useEffect(
    () => controller.store.onSendDropped((sent) => sendDroppedRef.current(sent)),
    [controller],
  );

  /** Puts the box a menu row leaves into the box, and the caret after the row's text. */
  const put = (next: { readonly text: string; readonly caret: number }): void => {
    update(next.text);
    setCaret(next.caret);
    caretLater(next.text, next.caret, false);
  };

  /**
   * Puts the menu's row into the text. A row of a mention with spaces whose answer is still coming is put in once the
   * answer still has it, and only if the box was not changed meanwhile (#2846). `orSend`: Enter on a command before
   * omp's commands were there: with no such command, the text is sent as it is; Enter again meanwhile sends the command.
   */
  const commandComing = useRef<{
    readonly typed: string;
    sends: "auto" | "followUp" | null;
  } | null>(null);
  const take = (index: number, orSend: "auto" | "followUp" | null = null): void => {
    const next = menu.pick(index);
    if (next === null) return;
    const taken = (row: {
      readonly text: string;
      readonly caret: number;
      readonly mention?: string;
    }) => {
      if (row.mention !== undefined) fileMentions.current.add(row.mention);
      put(shortenMentions(row.text, row.caret, mentionLinks));
    };
    if (next instanceof Promise) {
      const typed = textRef.current;
      const coming = { typed, sends: null as "auto" | "followUp" | null };
      commandComing.current = coming;
      void next.then((later) => {
        if (commandComing.current === coming) commandComing.current = null;
        if (textRef.current !== typed) return;
        if (later !== null) taken(later);
        const mode = later === null ? orSend : coming.sends;
        if (mode !== null) setWaitingToSend(mode);
      });
      return;
    }
    taken(next);
  };

  /**
   * Up on the first row the box draws goes back through what was sent, Down on the last row forward, back to what was
   * typed. A long line wraps over several rows: the arrows move through them first.
   */
  const browse = (step: 1 | -1, box: HTMLTextAreaElement): boolean => {
    const value = textRef.current;
    if (box.selectionStart !== box.selectionEnd) return false;
    if (!caretOnEdgeRow(box, step < 0 ? "first" : "last")) return false;
    const at = browsing.current;
    if (at === null && (step > 0 || history.length === 0)) return false;
    const kept = at?.kept ?? value;
    const index = (at?.index ?? history.length) + step;
    if (index < 0) return true;
    if (index >= history.length) {
      browsing.current = null;
      update(kept);
    } else {
      browsing.current = { index, kept };
      update(history[index] as string);
    }
    requestAnimationFrame(() => {
      const end = textRef.current.length;
      boxRef.current?.setSelectionRange(end, end);
    });
    return true;
  };

  const answerApproval = (id: string, answer: "once" | "deny"): void => {
    controller
      .answer(id, answer)
      .catch((failure: unknown) => setError(`Not sent: ${errorText(failure)}`));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.nativeEvent.isComposing || isImeEnter(event)) return;
    if (voiceAvailable && matchesHotkey(event.nativeEvent, KEYS.voice.hotkey)) {
      event.preventDefault();
      startVoice();
      return;
    }
    if (menu.menu !== null) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        menu.move(event.key === "ArrowDown" ? 1 : -1);
        return;
      }
      const takes = (event.key === "Enter" || event.key === "Tab") && !event.shiftKey;
      if (takes && (menu.menu.items.length > 0 || menu.menu.reading)) {
        event.preventDefault();
        const modified = event.ctrlKey || event.metaKey;
        const sends = event.key === "Enter" && (modified || !(phone || onScreenKeyboard()));
        const mode = menu.menu.reading && sends ? (modified ? "followUp" : "auto") : null;
        const coming = menu.menu.reading ? commandComing.current : null;
        if (coming?.typed === textRef.current) coming.sends = mode;
        else take(menu.menu.active, mode);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        menu.dismiss();
        return;
      }
    }
    const modified = event.ctrlKey || event.metaKey;
    // An approval waits: Ctrl+Enter approves it once, Esc denies it.
    if (approval !== null && event.key === "Enter" && modified && !event.shiftKey) {
      event.preventDefault();
      answerApproval(approval, "once");
      return;
    }
    if (approval !== null && event.key === "Escape") {
      event.preventDefault();
      answerApproval(approval, "deny");
      return;
    }
    // Paused: Esc, Enter or Space in an empty box resume, as on omp's pause screen.
    const resumes = event.key === "Escape" || event.key === "Enter" || event.key === " ";
    if (pausedAt !== null && resumes && textRef.current === "" && !modified && !event.altKey) {
      event.preventDefault();
      resume();
      return;
    }
    if (event.key === "Tab" && event.shiftKey && !modified && !event.altKey) {
      event.preventDefault();
      controller
        .cycleThinking()
        .catch((failure: unknown) => setError(`Could not change it: ${errorText(failure)}`));
      return;
    }
    if (event.altKey && !modified && !event.shiftKey) {
      if (event.code === "KeyP") {
        event.preventDefault();
        onModelPickerOpenChange(true);
        return;
      }
      if (event.code === "KeyR" && !working) {
        event.preventDefault();
        // omp's own `/retry`: the last failed turn, again.
        controller
          .send("/retry")
          .catch((failure: unknown) => setError(`Not sent: ${errorText(failure)}`));
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        const last = lastQueued(queue, going);
        if (last !== null) takeBack(last.message, last.queue);
        return;
      }
    }
    if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !modified && !event.altKey) {
      if (!event.shiftKey && browse(event.key === "ArrowUp" ? -1 : 1, event.currentTarget)) {
        event.preventDefault();
        return;
      }
    }
    if (event.key !== "Enter" || event.shiftKey || event.altKey) return;
    // An on-screen keyboard has no Ctrl or Shift for a new line: its return key adds one, and the Send button sends. A
    // phone has one always; a tablet while its on-screen keyboard is up (an iPad typing on a hardware keyboard sends on
    // Enter, which has Shift for a new line).
    if ((phone || onScreenKeyboard()) && !modified) return;
    event.preventDefault();
    send(modified ? "followUp" : "auto");
  };

  /** omp's `!` or `$` mode while the text starts with one: with the settings on a desktop, above the text on a phone. */
  const shellBadge = shell !== null && (
    <span
      data-tour="shell-mode"
      className="min-w-0 truncate rounded-md bg-l2 px-2 py-0.5 font-mono text-xs text-t1"
    >
      {shell.method}
      {shell.excludeFromContext ? " · not in context" : ""}
    </span>
  );
  /** The box's settings: on a desktop under the text, on a phone in the ＋ sheet (`PlusMenu`). */
  const settings = (
    <>
      <ModelPicker
        controller={controller}
        model={model}
        role={role}
        roles={roles}
        disabled={starting}
        open={modelPickerOpen}
        onOpenChange={onModelPickerOpenChange}
        onError={(failure) => setError(`Could not change it: ${errorText(failure)}`)}
      />
      {thinkingLevel !== null && (
        <ThinkingMenu
          controller={controller}
          level={thinkingLevel}
          disabled={starting}
          onError={(failure) => setError(`Could not change it: ${errorText(failure)}`)}
        />
      )}
      <PlanChip
        controller={controller}
        status={planMode}
        disabled={starting}
        onError={(failure) => setError(`Plan mode: ${errorText(failure)}`)}
        onlyWhileOn={!phone}
      />
      <GoalChip controller={controller} goal={goal} />
    </>
  );
  const status =
    error ??
    (waitingToSend === null
      ? null
      : starting
        ? "Sends once the chat is open"
        : uploading
          ? "Sends once the files are uploaded"
          : null);
  /**
   * Files from the device's own picker, on every device (#2783, #2830): any kind, as dropping or pasting takes. On an
   * iPhone the picker offers the photo library, the camera and Files; a photo comes as JPEG (Safari converts HEIC). A
   * computer has its button under the text; a phone has it in the ＋ sheet (`PlusMenu`).
   */
  const pickerInput = (
    <input
      ref={picker}
      type="file"
      multiple
      hidden
      aria-label="Files to attach"
      onChange={(event) => {
        const picked = [...(event.currentTarget.files ?? [])];
        event.currentTarget.value = "";
        if (picked.length > 0) addFiles(picked);
      }}
    />
  );
  const attachButton = (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="text-t3 hover:text-t1 tablet:size-11"
            aria-label="Attach files"
            data-tour="attach-files"
            disabled={closed}
            onClick={() => picker.current?.click()}
          >
            <Paperclip />
          </Button>
        }
      />
      <TooltipContent>Attach files, or drop them on the box</TooltipContent>
    </Tooltip>
  );
  /**
   * "Add a secret" (omp's Hide Secrets): a key or password pasted into a hidden field goes to omp's secrets file, and
   * its placeholder goes into the message where the caret is, so the AI sees the placeholder and omp puts the value in
   * a command that uses it. The key button on a computer, a row of the ＋ sheet on a phone, and the palette.
   */
  const addingSecret = useSyncExternalStore(
    controller.addSecretToggle.subscribe,
    controller.addSecretToggle.getSnapshot,
  );
  const secretDialog = (
    <AddSecretDialog
      client={controller.client}
      open={addingSecret}
      onOpenChange={(open) =>
        open ? controller.addSecretToggle.show() : controller.addSecretToggle.hide()
      }
      intro="Its placeholder goes into your message where the cursor is."
      onSaved={(saved) => {
        if (saved.placeholder !== null) insertRef.current(saved.placeholder);
      }}
    />
  );
  const secretButton = (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="text-t3 hover:text-t1 tablet:size-11"
            aria-label="Add a secret"
            data-tour="add-secret"
            onClick={() => controller.addSecretToggle.show()}
          >
            <KeyRound />
          </Button>
        }
      />
      <TooltipContent>Add a secret: the AI sees only its placeholder</TooltipContent>
    </Tooltip>
  );
  const micButton = voiceAvailable ? (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant={phone ? "secondary" : "ghost"}
            size={phone ? "icon" : "icon-sm"}
            className={phone ? PHONE_BOX_KEY : "text-t3 hover:text-t1 tablet:size-11"}
            aria-label="Voice input"
            data-tour="voice-input"
            disabled={closed}
            onClick={startVoice}
            onContextMenu={(event) => {
              event.preventDefault();
              setRecentOpen(true);
            }}
          />
        }
      >
        <Mic />
      </TooltipTrigger>
      <TooltipContent>Voice input (Alt+V) · right-click: recent recordings</TooltipContent>
    </Tooltip>
  ) : null;
  /** A recording's text goes into the box after what is typed; Send then sends it, as the Send button would. */
  const takeVoice = (spoken: string, andSend: boolean): void => {
    const next = withSpoken(textRef.current, spoken);
    if (next !== textRef.current) {
      update(next);
      setCaret(next.length);
      caretLater(next, next.length, true);
    }
    if (andSend) send("auto");
  };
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
      : "Message omp");
  /** Something to send: text, pictures or files. */
  const typed = text.trim().length > 0 || attachments.length > 0 || files.length > 0;
  /** Queue for later (#14) takes typed words alone, for a chat that is open. */
  const canQueue =
    text.trim().length > 0 &&
    attachments.length === 0 &&
    files.length === 0 &&
    controller.threadId !== null;
  /** A message is on its way and the box is empty: the button says so. With the next one typed it sends that one. */
  const waiting = sending && !typed;
  /** Queue, not Send: omp works, and no message of this box is still on its way (the chat works for it already). */
  const queueing = working && !waiting;
  /**
   * The button beside the text, a full-size target on a phone. Send while omp is idle. While omp works: Stop for an
   * empty box, and Queue once something is typed, which hands the message to omp as Enter does (omp takes it in at once
   * or after its current step, by its Interrupt Mode) without ending the reply, so a phone, whose return key adds a
   * line, queues without stopping omp. A message on its way (the box is empty already) keeps the button, turning, until
   * the server has it: Stop shows only then.
   */
  const sendOrStop =
    working && !typed && !justQueued && !sending ? (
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
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="submit"
              variant={queueing ? "outline" : "default"}
              size={phone ? "icon" : "icon-sm"}
              className={`${phone ? PHONE_BOX_KEY : "tablet:size-11"}${queueing ? " text-accent-ink" : ""}`}
              aria-label={queueing ? "Queue" : "Send"}
              data-tour="send-button"
              disabled={closed || !typed}
            />
          }
        >
          {/* A send still on its way (a slow link): the box is empty already, and the button says it goes. */}
          {waiting ? <LoaderCircle className="animate-spin" /> : <ArrowUp />}
        </TooltipTrigger>
        <TooltipContent>
          {waiting
            ? "Sending…"
            : queueing
              ? "Queue (Enter): omp takes it in without stopping"
              : "Send (Enter)"}
        </TooltipContent>
      </Tooltip>
    );
  const hasPills = agentsTotal > 0 || todos.some((phase) => phase.tasks.length > 0);
  const pills = hasPills && (
    <>
      <TodoPill phases={todos} />
      <AgentsPill running={agentsRunning} total={agentsTotal} onOpen={onOpenAgents} />
    </>
  );

  /** A quick prompt from the phone's panel, sent at once: a steer while omp works, the next message when it is idle. */
  const sendPrompt = (prompt: string): void => {
    if (closed) return;
    countSends(1);
    setError(null);
    controller
      .send(prompt, "auto", [])
      .catch((failure: unknown) => setError(`Not sent: ${errorText(failure)}`))
      .finally(() => countSends(-1));
  };

  /** The text's face, size, padding and line height: the box's, and the same for the chips behind it. */
  const boxText = phone
    ? "px-2 py-[11px] text-[length:var(--host-text-size,1rem)] leading-snug"
    : "px-3.5 pt-3 pb-1 text-[length:var(--host-text-size,0.875rem)] leading-normal";
  const marks = tokensIn(text, knownMentions());

  return (
    <div className="composer-foot px-4 pt-2 pb-4 max-sm:px-2">
      <div className="relative mx-auto max-w-[720px]">
        {/* On a phone the pills live in the top bar (`PhoneDetailsButton`): no row of their own above the box. */}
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
        ) : (
          // On a computer the line keeps its room while nothing runs, so the chat does not move when a turn starts or ends.
          !phone && <WorkingRowSpace />
        )}
        {roleTrack !== null && <RoleTrack track={roleTrack} onDone={onRoleTrackDone} />}
        <QueuedMessages queue={queue} going={going} onTakeBack={takeBack} />
        {hasPills && !phone && (
          <div className="flex min-w-0 items-center gap-1.5 px-1 pb-2">{pills}</div>
        )}
        {/* An error has a line of its own, as wide as the box and wrapping: a cut one can't be read. */}
        {status !== null && (phone || error !== null) && (
          <p
            className={`px-1 pb-1.5 text-xs text-pretty break-words ${error === null ? "text-t2" : "text-bad-ink"}`}
            role="status"
          >
            {status}
          </p>
        )}
        {voiceAvailable && voice.snapshot.recovered.length > 0 && (
          <p role="status" className="flex items-center gap-2 px-1 pb-1.5 text-xs text-t2">
            <span className="min-w-0 flex-1">
              A recording cut off by a reload was kept: its text is in Recent recordings.
            </span>
            <button
              type="button"
              className="underline underline-offset-2"
              onClick={() => {
                setRecentOpen(true);
                voice.session.dismissRecovered();
              }}
            >
              Open
            </button>
            <button
              type="button"
              className="text-t3 hover:text-t1"
              aria-label="Dismiss"
              onClick={() => voice.session.dismissRecovered()}
            >
              <X className="size-3.5" />
            </button>
          </p>
        )}
        {lite !== null && <EmbedContextChip />}
        <ExtensionWidgets widgets={widgets} placement="aboveEditor" />
        {voice.elsewhere && (
          <RecordingElsewhere
            session={voice.session}
            snapshot={voice.snapshot}
            onClose={voice.closeElsewhere}
          />
        )}
        {recordingHere ? (
          <RecordingBar
            session={voice.session}
            snapshot={voice.snapshot}
            phone={phone}
            onText={takeVoice}
            onCancel={() => boxRef.current?.focus({ preventScroll: true })}
            onRecent={() => setRecentOpen(true)}
          />
        ) : (
          <form
            data-tour="message-box"
            // `--box-r`: the box's radius, which a style sets (looks.css) and a phone's keys follow (`PHONE_BOX_KEY`).
            className={`composer-box relative rounded-[var(--box-r)] border bg-card [--box-r:var(--r-card)] ${dragging ? "border-primary" : "border-l2 focus-within:border-l4"}`}
            onSubmit={(event) => {
              event.preventDefault();
              send("auto");
            }}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes("Files")) return;
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                setDragging(false);
            }}
            onDrop={(event) => {
              if (event.dataTransfer.files.length === 0) return;
              event.preventDefault();
              setDragging(false);
              addFiles([...event.dataTransfer.files]);
            }}
          >
            {menu.menu !== null && (
              <ComposerMenu
                kind={menu.menu.kind}
                label={menu.menu.label}
                items={menu.menu.items}
                active={menu.menu.active}
                empty={menu.menu.empty}
                onPick={(index) => take(index)}
              />
            )}
            {(attachments.length > 0 || files.length > 0) && (
              // A phone keeps them on one row that scrolls sideways: the box stays low.
              <ul
                aria-label="Attachments"
                className="flex flex-wrap gap-2 px-3 pt-3 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:px-2 max-sm:pt-2 max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden"
              >
                {attachments.map((attachment, place) => (
                  <li
                    key={attachment.id}
                    title={attachment.name}
                    className="flex shrink-0 items-center gap-1.5 rounded-md border border-l2 bg-raise p-1 max-sm:py-0"
                  >
                    <img
                      src={`data:${attachment.image.mimeType};base64,${attachment.image.data}`}
                      alt=""
                      className="size-7 rounded-sm object-cover"
                    />
                    <span className="max-w-40 truncate text-xs text-t2">Image {place + 1}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="text-t3 hover:text-t1"
                      aria-label={`Remove Image ${place + 1}`}
                      onClick={() => removePicture(place)}
                    >
                      <X />
                    </Button>
                  </li>
                ))}
                {files.map((file) => (
                  <li
                    key={file.id}
                    className="flex shrink-0 items-center gap-1.5 rounded-md border border-l2 bg-raise p-1 max-sm:py-0"
                  >
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-sm bg-secondary text-t2">
                      <FileText className="size-4" />
                    </span>
                    <span className="max-w-40 truncate text-xs text-t2">{file.name}</span>
                    {file.failed !== undefined ? (
                      <>
                        <span role="alert" title={file.failed} className="text-xs text-bad-ink">
                          Not uploaded
                        </span>
                        {picked.current.has(file.id) && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => {
                              const again = picked.current.get(file.id);
                              if (again !== undefined) uploadAs(file.id, again);
                            }}
                          >
                            Try again
                          </Button>
                        )}
                      </>
                    ) : (
                      <span className="text-xs text-t3 tabular-nums">
                        {file.progress === null ? file.size : `${Math.floor(file.progress * 100)}%`}
                      </span>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className="text-t3 hover:text-t1"
                      aria-label={`Remove ${file.name}`}
                      onClick={() => removeFile(file)}
                    >
                      <X />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {pickerInput}
            {secretDialog}
            {phone && shellBadge !== false && <div className="flex px-3 pt-2">{shellBadge}</div>}
            {/* ＋, the text, ⚡ and Send are a finger's 44 pt each: an even inset keeps them centred, the box no taller.
              Longer text takes a row of its own above them (`tall`). */}
            <div
              className={
                phone ? `flex items-end gap-1.5 p-[3px]${tall ? " flex-wrap" : ""}` : undefined
              }
            >
              {phone && (
                <PlusMenu
                  open={plusOpen}
                  onOpenChange={setPlusOpen}
                  settings={settings}
                  closed={closed}
                  onAttach={() => picker.current?.click()}
                  onAddSecret={() => controller.addSecretToggle.show()}
                  onQuickPrompts={() => {
                    setPanel(true);
                    boxRef.current?.blur();
                  }}
                  queueLater={
                    canQueue ? (
                      <QueueLater
                        phone
                        disabled={closed}
                        onQueue={async (when) => {
                          await queueLater(when);
                          // The message left the box: the ＋ sheet it was queued from closes with its own.
                          setPlusOpen(false);
                        }}
                      />
                    ) : null
                  }
                  {...(working || pausedAt !== null
                    ? {
                        pause: {
                          paused: pausedAt !== null,
                          onPress: pausedAt !== null ? resume : pause,
                        },
                      }
                    : {})}
                  {...(voiceAvailable
                    ? { voice: { onStart: startVoice, onRecent: () => setRecentOpen(true) } }
                    : {})}
                />
              )}
              {/* The references (`boxTokens.ts`) as chips behind the text: the same text, font, padding and wrapping, its
                letters clear, each reference marked; it scrolls with the box. */}
              <div
                className={`relative w-full ${phone ? `min-w-0${tall ? " order-first basis-full" : ""}` : ""}`}
              >
                {marks.length > 0 && (
                  <div
                    ref={marksRef}
                    data-box-marks
                    aria-hidden="true"
                    className={`pointer-events-none absolute inset-0 overflow-y-auto whitespace-pre-wrap break-words text-transparent ${boxText}`}
                  >
                    {marked(text, marks)}
                  </div>
                )}
                <textarea
                  ref={boxRef}
                  // Six lines at most on a phone, twelve on a computer, each plus its padding: a full box shows whole
                  // lines. A computer's also leaves its buttons in a short window (35% of it at most). A phone's empty
                  // box keeps its placeholder (the model's name) on one line: WebKit ignores `white-space` on
                  // `::placeholder`, so a long name wrapped and was cut by the box; it takes `placeholder-shown` instead.
                  className={`relative block w-full resize-none bg-transparent text-t1 outline-none [field-sizing:content] placeholder:text-t3 ${boxText} ${phone ? "max-h-[calc(6lh_+_22px)] min-h-[1lh] min-w-0 placeholder:truncate placeholder-shown:truncate" : "max-h-[min(calc(12lh_+_1rem),35dvh)] min-h-[2lh]"}`}
                  aria-label="Message"
                  data-live={live}
                  placeholder={closed ? "This chat could not be opened" : readyPlaceholder}
                  value={text}
                  rows={phone ? 1 : 2}
                  // The keyboard takes the quick panel's place.
                  onFocus={() => setPanel(false)}
                  onChange={(event) => {
                    setError(null);
                    // Typing makes what is in the box the text, wherever Up and Down had got to.
                    browsing.current = null;
                    const area = event.target;
                    // An edit that touched part of a reference takes it whole (an input method's word in the making is left
                    // to finish first). A picture stays as omp keeps it: one whose name is gone is left out of the message
                    // when the text names others.
                    const kept = (event.nativeEvent as InputEvent).isComposing
                      ? null
                      : keepWhole(
                          textRef.current,
                          area.value,
                          area.selectionStart,
                          tokensIn(textRef.current, knownMentions()),
                        );
                    if (kept !== null) {
                      put(kept);
                      return;
                    }
                    update(area.value);
                    setCaret(area.selectionStart);
                  }}
                  onSelect={(event) => {
                    // The caret never rests inside a reference, and a selection takes one whole or not at all.
                    const area = event.currentTarget;
                    const { selectionStart: start, selectionEnd: end } = area;
                    const snapped = snapSelection(
                      start,
                      end,
                      tokensIn(area.value, knownMentions()),
                      lastCaret.current,
                    );
                    if (snapped.start !== start || snapped.end !== end)
                      area.setSelectionRange(snapped.start, snapped.end, area.selectionDirection);
                    lastCaret.current =
                      area.selectionDirection === "backward" ? snapped.start : snapped.end;
                    setCaret(snapped.start);
                  }}
                  onScroll={(event) => {
                    if (marksRef.current !== null)
                      marksRef.current.scrollTop = event.currentTarget.scrollTop;
                  }}
                  onKeyDown={onKeyDown}
                  onPaste={(event) => {
                    const data = event.clipboardData;
                    const files = [...data.files];
                    const text = data.getData("text/plain");
                    // A file manager's copy: its files' addresses, and their paths as text (#2833). Text copied from a page
                    // or a program goes in as text, as before, also when a picture of it comes along (a spreadsheet's).
                    const copied = pastesCopiedFiles(data.getData("text/uri-list"), text);
                    if (files.length > 0 && (text === "" || copied)) {
                      event.preventDefault();
                      addFiles(files);
                      return;
                    }
                    if (desktopBridge() === null || (text !== "" && !copied)) return;
                    event.preventDefault();
                    pasteFromWindow(event.currentTarget, text);
                  }}
                />
              </div>
              {phone && tall && <span aria-hidden className="flex-1" />}
              {/* Every key keeps its place (owner, Dec 21: "make it so that it's always the same"): the mic in a place
                of its own, then ⚡ and Send/Stop always at the end, so nothing moves when a reply starts, text is
                typed or voice input turns out to be on. */}
              {phone &&
                (micButton ?? <span aria-hidden className={`${PHONE_BOX_KEY} invisible`} />)}
              {phone && (
                <QuickPromptsKey
                  open={panel}
                  onPress={() => {
                    if (panel) {
                      setPanel(false);
                      // Within the tap, so the keyboard comes back up.
                      boxRef.current?.focus({ preventScroll: true });
                    } else {
                      setPanel(true);
                      boxRef.current?.blur();
                    }
                  }}
                />
              )}
              {phone && sendOrStop}
            </div>
            {!phone && (
              // One row at any width, Send at its end (#2845's narrow side panels): the row is a container, so when it
              // is short of room the model's name shortens, and below 22rem the thinking level and Plan show only
              // their icons (`ThinkingMenu`, `PlanChip`). Narrower still (a side bar of 160 px) the controls scroll
              // sideways and Send keeps its place; 3 px inside the scroller keep the focus rings whole.
              <div className="@container flex min-w-0 items-center gap-1 px-2 pb-2">
                <div
                  ref={controlsRow}
                  className="row-scroll -m-[3px] flex min-w-0 items-center gap-1 p-[3px]"
                >
                  {attachButton}
                  {secretButton}
                  {shellBadge}
                  {settings}
                </div>
                <span
                  className="min-w-0 flex-1 truncate px-1 text-right text-xs text-t3"
                  role="status"
                >
                  {error === null ? status : null}
                </span>
                {/* Queue for later shows while something is typed, left of the keys that always keep their place. */}
                {canQueue && <QueueLater phone={false} disabled={closed} onQueue={queueLater} />}
                {/* Voice input sits just left of Send: the two ways to say something, side by side. */}
                {micButton}
                {sendOrStop}
              </div>
            )}
          </form>
        )}
        <ExtensionWidgets widgets={widgets} placement="belowEditor" />
        {voiceAvailable && (
          <RecentRecordings
            client={controller.client}
            open={recentOpen}
            onOpenChange={setRecentOpen}
            onInsert={(spoken) => takeVoice(spoken, false)}
            onAttach={(file) => addFiles([file])}
          />
        )}
        {phone && panel && (
          <QuickPanel
            history={history}
            disabled={closed}
            onSend={sendPrompt}
            onPut={(prompt) => {
              boxRef.current?.focus({ preventScroll: true });
              insertRef.current(prompt);
            }}
          />
        )}
      </div>
    </div>
  );
});
