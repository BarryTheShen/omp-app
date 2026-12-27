import type { ThreadId } from "@omp-app/contracts";
import { ArrowUp, KeyRound, LoaderCircle, Mic, Paperclip, X } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isImeEnter } from "../keys/ime";
import { KEYS } from "../keys/table";
import { usePhone } from "../phone";
import { AddSecretDialog } from "../secrets/AddSecretDialog";
import type { AddSecretToggle } from "../secrets/secrets";
import { useSidewaysRow } from "../sidewaysRow";
import { matchesHotkey } from "../tour/keys";
import { onScreenKeyboard } from "../viewport";
import type { VoicePlace } from "../voice/place";
import { RecentRecordings } from "../voice/RecentRecordings";
import { RecordingBar } from "../voice/RecordingBar";
import { RecordingElsewhere } from "../voice/RecordingElsewhere";
import { useVoiceInput, withSpoken } from "../voice/useVoice";
import { BoxAttachments } from "./BoxAttachments";
import { BoxField } from "./BoxField";
import { ComposerMenu } from "./ComposerMenu";
import type { ChatController } from "./controller";
import { shortenMentions } from "./mentionLabels";
import { PlusMenu } from "./PlusMenu";
import { PHONE_BOX_KEY } from "./phoneBoxKey";
import { QuickPanel } from "./QuickPanel";
import { QuickPromptsKey } from "./QuickPromptsKey";
import type { BoxState } from "./triggers";
import { useComposerMenu } from "./useComposerMenu";
import type { MessageBoxState, SendMode } from "./useMessageBox";

const NEVER = () => () => undefined;

/**
 * A message box as it is drawn everywhere: in a chat, in a Workbench thread, and at the foot of a chat's Workbench. The
 * text with its references kept whole, the pictures and files that go with it, the `@` (and a chat's `/`) menu, voice
 * input with its recording bar in the box's place, secrets, and on a phone ＋, the mic, ⚡ and Send as a finger's keys.
 * Enter sends, Shift+Enter or Alt+Enter adds a line; with an on-screen keyboard Enter adds a line and the button
 * sends. What only one kind of box has comes in from its owner: a chat's settings, its Stop and queue, its own keys.
 */
export function MessageBox({
  box,
  place,
  menuOf,
  mentionsOnly = false,
  to,
  namesChats = false,
  label,
  placeholder,
  closed = false,
  live,
  autoFocus = false,
  tour = false,
  hint = null,
  settings,
  badge = null,
  sendKey,
  queueLater,
  pause,
  secret,
  quick,
  onKey,
  above,
  below,
}: {
  readonly box: MessageBoxState;
  /** Which box it is, for a recording begun in it. */
  readonly place: VoicePlace;
  /** The chat whose files, extensions and commands the menu offers; none: none of these. */
  readonly menuOf: ChatController | null;
  /** Only `@` opens it: the text is not run as a command. */
  readonly mentionsOnly?: boolean;
  /** The chat that gets what is written; null while it has no id. */
  readonly to: ThreadId | null;
  /** `@` offers the other chats too: who gets the message is told which ones it names. */
  readonly namesChats?: boolean;
  readonly label: string;
  readonly placeholder: string;
  /** Its chat could not be opened: nothing typed waits to be sent. */
  readonly closed?: boolean;
  readonly live?: boolean;
  /** The box takes the keys when it appears (on a computer: a phone's keyboard is not raised unasked). */
  readonly autoFocus?: boolean;
  /** Its parts carry their names for a tour's steps: the chat's box alone, as a page has one of each. */
  readonly tour?: boolean;
  /** A short word on the box's foot (what Enter does, that a send runs); a phone has no room for it. */
  readonly hint?: string | null;
  /** A chat's settings: on a computer under the text, on a phone in the ＋ sheet. */
  readonly settings?: ReactNode;
  /** What the text is run as (omp's `!` or `$`): with the settings on a computer, above the text on a phone. */
  readonly badge?: ReactNode;
  /** The key at the end of the box; without one, Send. */
  readonly sendKey?: ReactNode;
  /** Queue for later (#14), while something is typed that it takes. */
  readonly queueLater?: ReactNode;
  /** Pause or Resume in the ＋ sheet, while omp works or the chat is paused. */
  readonly pause?: { readonly paused: boolean; readonly onPress: () => void } | undefined;
  /** "Add a secret"; null for a chat whose program would not put the value in its placeholder's place. */
  readonly secret: AddSecretToggle | null;
  /** ⚡ on a phone: what was sent from here before, and how a prompt goes at once. */
  readonly quick: {
    readonly where: "chat" | "thread";
    readonly history: readonly string[] | null;
    readonly onSend: (prompt: string) => void;
  };
  /** The owner's own keys, after the menu's and before Enter: true when it took the press. */
  readonly onKey?: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  readonly above?: ReactNode;
  readonly below?: ReactNode;
}): ReactNode {
  const { client, text: words, files } = box;
  const { text, field } = words;
  const phone = usePhone();
  const named = (name: string): string | undefined => (tour ? name : undefined);
  // Once it is asked to (it appears for a thread just opened): on a computer only.
  useEffect(() => {
    if (autoFocus && !phone) field.current?.focus({ preventScroll: true });
  }, [autoFocus, phone, field]);
  const picker = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  /** The row's controls under the box: sideways in a side bar too narrow for them, Send staying at the end. */
  const controlsRow = useSidewaysRow(null);
  /** Whether the phone's quick panel is open, in the keyboard's place. */
  const [panel, setPanel] = useState(false);
  /**
   * Voice input (V259): the mic shows while it is on, a transcription server is named and this browser can record. The
   * page has one recording at a time; the box that started it shows the recording bar in its own place.
   */
  const {
    available: voiceAvailable,
    recordingHere,
    start: startVoice,
    ...voice
  } = useVoiceInput(client, place);
  const [recentOpen, setRecentOpen] = useState(false);
  /**
   * A phone's text on a row of its own, across the box, with ＋, ⚡ and Send on the row under it: once the text needs a
   * second line beside them (where it has some 220 pt), until the box is empty again. Not back to one row when it
   * fits the wider line again, so the box cannot flip back and forth as it reflows.
   */
  const [tall, setTall] = useState(false);
  useLayoutEffect(() => {
    const area = field.current;
    if (!phone || text === "") {
      setTall(false);
      return;
    }
    if (tall || area === null) return;
    const style = getComputedStyle(area);
    const line = Number.parseFloat(style.lineHeight);
    const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
    if (area.scrollHeight - padding > line * 1.5) setTall(true);
  }, [phone, text, tall, field]);

  const menu = useComposerMenu(menuOf, text, words.caret, words.links, {
    client,
    mentionsOnly,
    to,
    namesChats,
  });
  /**
   * Puts the menu's row into the text. A row of a mention with spaces whose answer is still coming is put in once the
   * answer still has it, and only if the box was not changed meanwhile (#2846). `orSend`: Enter on a command before
   * omp's commands were there: with no such command, the text is sent as it is; Enter again meanwhile sends the command.
   */
  const commandComing = useRef<{ readonly typed: string; sends: SendMode | null } | null>(null);
  const take = (index: number, orSend: SendMode | null = null): void => {
    const next = menu.pick(index);
    if (next === null) return;
    const taken = (row: BoxState): void => {
      if (row.mention !== undefined) words.fileMentions.add(row.mention);
      words.put(shortenMentions(row.text, row.caret, words.links));
    };
    if (next instanceof Promise) {
      const typed = words.now();
      const coming = { typed, sends: null as SendMode | null };
      commandComing.current = coming;
      void next.then((later) => {
        if (commandComing.current === coming) commandComing.current = null;
        if (words.now() !== typed) return;
        if (later !== null) taken(later);
        const mode = later === null ? orSend : coming.sends;
        if (mode !== null) box.sendOnce(mode);
      });
      return;
    }
    taken(next);
  };

  /** A recording's text goes into the box after what is typed; Send then sends it, as the Send button would. */
  const takeVoice = (spoken: string, andSend: boolean): void => {
    const next = withSpoken(words.now(), spoken);
    if (next !== words.now()) words.put({ text: next, caret: next.length }, true);
    if (andSend) box.send("auto");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.nativeEvent.isComposing || isImeEnter(event)) return;
    if (voiceAvailable && matchesHotkey(event.nativeEvent, KEYS.voice.hotkey)) {
      event.preventDefault();
      startVoice();
      return;
    }
    const modified = event.ctrlKey || event.metaKey;
    // An on-screen keyboard has no Ctrl or Shift for a new line: its return key adds one, and the Send button sends. A
    // phone has one always; a tablet while its on-screen keyboard is up (an iPad typing on a hardware keyboard sends on
    // Enter, which has Shift for a new line).
    const sends = modified || !(phone || onScreenKeyboard());
    if (menu.menu !== null) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        menu.move(event.key === "ArrowDown" ? 1 : -1);
        return;
      }
      const takes = (event.key === "Enter" || event.key === "Tab") && !event.shiftKey;
      if (takes && (menu.menu.items.length > 0 || menu.menu.reading)) {
        event.preventDefault();
        const mode =
          menu.menu.reading && event.key === "Enter" && sends
            ? modified
              ? "followUp"
              : "auto"
            : null;
        const coming = menu.menu.reading ? commandComing.current : null;
        if (coming?.typed === words.now()) coming.sends = mode;
        else take(menu.menu.active, mode);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        menu.dismiss();
        return;
      }
    }
    if (onKey?.(event) === true) return;
    if (event.key !== "Enter" || event.shiftKey || event.altKey || !sends) return;
    event.preventDefault();
    box.send(modified ? "followUp" : "auto");
  };

  const status = box.problem ?? box.waitsFor;
  const attach = box.takesFiles ? "Attach files" : "Add images";
  const attachKey = (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="text-t3 hover:text-t1 tablet:size-11"
            aria-label={attach}
            data-tour={named("attach-files")}
            disabled={closed}
            onClick={() => picker.current?.click()}
          >
            <Paperclip />
          </Button>
        }
      />
      <TooltipContent>{attach}, or drop them on the box</TooltipContent>
    </Tooltip>
  );
  /**
   * "Add a secret" (omp's Hide Secrets): a key or password pasted into a hidden field goes to omp's secrets file, and
   * its placeholder goes into the message where the caret is, so the AI sees the placeholder and omp puts the value in
   * a command that uses it. The key button on a computer, a row of the ＋ sheet on a phone, and the palette.
   */
  const addingSecret = useSyncExternalStore(
    secret?.subscribe ?? NEVER,
    () => secret?.getSnapshot() ?? false,
  );
  const secretKey = secret !== null && (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="text-t3 hover:text-t1 tablet:size-11"
            aria-label="Add a secret"
            data-tour={named("add-secret")}
            onClick={() => secret.show()}
          >
            <KeyRound />
          </Button>
        }
      />
      <TooltipContent>Add a secret: the AI sees only its placeholder</TooltipContent>
    </Tooltip>
  );
  const micKey = voiceAvailable ? (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant={phone ? "secondary" : "ghost"}
            size={phone ? "icon" : "icon-sm"}
            className={phone ? PHONE_BOX_KEY : "text-t3 hover:text-t1 tablet:size-11"}
            aria-label="Voice input"
            data-tour={named("voice-input")}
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
  const lastKey = sendKey ?? <SendKey disabled={closed || !box.typed} />;

  return (
    <>
      {/* An error has a line of its own, as wide as the box and wrapping: a cut one can't be read. */}
      {status !== null && (phone || box.problem !== null) && (
        <p
          className={`px-1 pb-1.5 text-xs text-pretty break-words ${box.problem === null ? "text-t2" : "text-bad-ink"}`}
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
      {above}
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
          onCancel={() => field.current?.focus({ preventScroll: true })}
          onRecent={() => setRecentOpen(true)}
        />
      ) : (
        <form
          data-tour={named("message-box")}
          // `--box-r`: the box's radius, which a style sets (looks.css) and a phone's keys follow (`PHONE_BOX_KEY`).
          className={`composer-box relative rounded-[var(--box-r)] border bg-card [--box-r:var(--r-card)] ${dragging ? "border-primary" : "border-l2 focus-within:border-l4"}`}
          onSubmit={(event) => {
            event.preventDefault();
            box.send("auto");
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
            files.add([...event.dataTransfer.files]);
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
          <BoxAttachments box={files} />
          {/* Files from the device's own picker, on every device (#2783, #2830): any kind, as dropping or pasting takes.
            On an iPhone the picker offers the photo library, the camera and Files; a photo comes as JPEG (Safari converts
            HEIC). A computer has its button under the text; a phone has it in the ＋ sheet (`PlusMenu`). */}
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            aria-label="Files to attach"
            onChange={(event) => {
              const picked = [...(event.currentTarget.files ?? [])];
              event.currentTarget.value = "";
              if (picked.length > 0) files.add(picked);
            }}
          />
          {secret !== null && (
            <AddSecretDialog
              client={client}
              open={addingSecret}
              onOpenChange={(open) => (open ? secret.show() : secret.hide())}
              intro="Its placeholder goes into your message where the cursor is."
              onSaved={(saved) => {
                if (saved.placeholder !== null) words.insert(saved.placeholder);
              }}
            />
          )}
          {phone && badge !== null && <div className="flex px-3 pt-2">{badge}</div>}
          {/* ＋, the text, ⚡ and Send are a finger's 44 pt each: an even inset keeps them centred, the box no taller.
            Longer text takes a row of its own above them (`tall`). */}
          <div
            className={
              phone ? `flex items-end gap-1.5 p-[3px]${tall ? " flex-wrap" : ""}` : undefined
            }
          >
            {phone && (
              <PlusMenu
                open={box.plusOpen}
                onOpenChange={box.setPlusOpen}
                settings={settings}
                closed={closed}
                onAttach={() => picker.current?.click()}
                onAddSecret={secret === null ? undefined : () => secret.show()}
                onQuickPrompts={() => {
                  setPanel(true);
                  field.current?.blur();
                }}
                queueLater={queueLater}
                tour={tour}
                {...(pause === undefined ? {} : { pause })}
                {...(voiceAvailable
                  ? { voice: { onStart: startVoice, onRecent: () => setRecentOpen(true) } }
                  : {})}
              />
            )}
            <BoxField
              box={box}
              label={label}
              placeholder={placeholder}
              phone={phone}
              live={live}
              className={phone ? `min-w-0${tall ? " order-first basis-full" : ""}` : ""}
              // The keyboard takes the quick panel's place.
              onFocus={() => setPanel(false)}
              onKeyDown={onKeyDown}
            />
            {phone && tall && <span aria-hidden className="flex-1" />}
            {/* Every key keeps its place: the mic in a place of its own, then ⚡ and Send/Stop always at the end, so
              nothing moves when a reply starts, text is typed or voice input turns out to be on. */}
            {phone && (micKey ?? <span aria-hidden className={`${PHONE_BOX_KEY} invisible`} />)}
            {phone && (
              <QuickPromptsKey
                open={panel}
                tour={tour}
                onPress={() => {
                  if (panel) {
                    setPanel(false);
                    // Within the tap, so the keyboard comes back up.
                    field.current?.focus({ preventScroll: true });
                  } else {
                    setPanel(true);
                    field.current?.blur();
                  }
                }}
              />
            )}
            {phone && lastKey}
          </div>
          {!phone && (
            // One row at any width, Send at its end (#2845's narrow side panels): the row is a container, so when it is
            // short of room the model's name shortens, and below 22rem the thinking level and Plan show only their
            // icons (`ThinkingMenu`, `PlanChip`). Narrower still (a side bar of 160 px) the controls scroll sideways and
            // Send keeps its place; 3 px inside the scroller keep the focus rings whole.
            <div className="@container flex min-w-0 items-center gap-1 px-2 pb-2">
              <div
                ref={controlsRow}
                className="row-scroll -m-[3px] flex min-w-0 items-center gap-1 p-[3px]"
              >
                {attachKey}
                {secretKey}
                {badge}
                {settings}
              </div>
              <span
                className="min-w-0 flex-1 truncate px-1 text-right text-xs text-t3"
                role="status"
              >
                {box.problem === null ? (box.waitsFor ?? hint) : null}
              </span>
              {/* Queue for later shows while something is typed, left of the keys that always keep their place. */}
              {queueLater}
              {/* Voice input sits just left of Send: the two ways to say something, side by side. */}
              {micKey}
              {lastKey}
            </div>
          )}
        </form>
      )}
      {below}
      {voiceAvailable && (
        <RecentRecordings
          client={client}
          open={recentOpen}
          onOpenChange={setRecentOpen}
          onInsert={(spoken) => takeVoice(spoken, false)}
          {...(box.takesFiles ? { onAttach: (file: File) => files.add([file]) } : {})}
        />
      )}
      {phone && panel && (
        <QuickPanel
          history={quick.history}
          where={quick.where}
          disabled={closed}
          onSend={quick.onSend}
          onPut={(prompt) => {
            field.current?.focus({ preventScroll: true });
            words.insert(shortenMentions(prompt, 0, words.links).text);
          }}
        />
      )}
    </>
  );
}

/** The key that sends, at the end of a box: a full-size target on a phone. */
export function SendKey({
  label = "Send",
  hint = `${label} (Enter)`,
  outlined = false,
  turning = false,
  disabled,
  tour = false,
}: {
  readonly label?: string;
  readonly hint?: string;
  /** Beside the plain one: what it does now is not a plain send (it queues). */
  readonly outlined?: boolean;
  /** A send is still on its way (a slow link): the box is empty already, and the key says it goes. */
  readonly turning?: boolean;
  readonly disabled: boolean;
  readonly tour?: boolean;
}): ReactNode {
  const phone = usePhone();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="submit"
            variant={outlined ? "outline" : "default"}
            size={phone ? "icon" : "icon-sm"}
            className={`${phone ? PHONE_BOX_KEY : "tablet:size-11"}${outlined ? " text-accent-ink" : ""}`}
            aria-label={label}
            data-tour={tour ? "send-button" : undefined}
            disabled={disabled}
          />
        }
      >
        {turning ? <LoaderCircle className="animate-spin" /> : <ArrowUp />}
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  );
}
