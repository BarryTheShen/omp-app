import type { AppClient } from "@omp-app/client";
import { ImagePlus, Mic, SendHorizontal, X } from "lucide-react";
import {
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { pastesCopiedFiles } from "../../chat/attachedFiles";
import { type Attachment, IMAGE_TYPES, MAX_IMAGE_BYTES, readImages } from "../../chat/attachments";
import {
  desktopBridge,
  readDesktopClipboardFiles,
  readDesktopClipboardPicture,
} from "../../desktop/bridge";
import { isImeEnter } from "../../keys/ime";
import { KEYS } from "../../keys/table";
import { isPhone } from "../../phone";
import { matchesHotkey } from "../../tour/keys";
import { onScreenKeyboard } from "../../viewport";
import { RecentRecordings } from "../../voice/RecentRecordings";
import { RecordingBar } from "../../voice/RecordingBar";
import { useVoiceInput, withSpoken } from "../../voice/useVoice";

/**
 * A Workbench text box with the chat message box's ways in: Enter sends (Shift+Enter a new line; a phone's Enter adds a
 * line, Send sends), it grows with its text, and voice input as the message box has it (the mic or Alt+V; the
 * recording bar takes the box's place; right-click the mic for recent recordings). `onSend` gets the text to send, so
 * a recording's Send sends its words at once. With `images`, pictures come in too (pasted, dropped, or **Add images**),
 * shown small above its foot until sent; a message of images alone can be sent.
 */
export function WorkbenchBox({
  client,
  label,
  placeholder,
  text,
  setText,
  onSend,
  busy,
  sendLabel = "Send",
  hint = "",
  autoFocus = false,
  images,
}: {
  readonly client: AppClient;
  readonly label: string;
  readonly placeholder: string;
  readonly text: string;
  readonly setText: (text: string) => void;
  readonly onSend: (text: string) => void;
  readonly busy: boolean;
  readonly sendLabel?: string;
  /** A short word on the box's foot, left of its buttons (what Enter does, or that a send runs). */
  readonly hint?: string;
  /** The box takes the keys when it appears (on a computer: a phone's keyboard is not raised unasked). */
  readonly autoFocus?: boolean;
  /** The pictures waiting to go with the text, and how to change them; absent: the box takes text only. */
  readonly images?: {
    readonly list: readonly Attachment[];
    readonly set: (next: readonly Attachment[]) => void;
  };
}): ReactNode {
  const voice = useVoiceInput(client);
  const [recentOpen, setRecentOpen] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const phone = isPhone();
  // Once it is asked to (it appears for a thread just opened): on a computer only.
  useEffect(() => {
    if (autoFocus && !phone) box.current?.focus({ preventScroll: true });
  }, [autoFocus, phone]);
  const picked = images?.list ?? [];
  const [refused, setRefused] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const send = (value: string): void => {
    if ((value.trim() === "" && picked.length === 0) || busy) return;
    onSend(value);
    // On a computer the box keeps the focus for the next words; a phone's keyboard goes down after a send.
    if (!phone) box.current?.focus({ preventScroll: true });
  };
  /** Pictures in: those a model reads go with the message while they fit; the rest are named as refused. */
  const take = async (files: readonly File[]): Promise<void> => {
    if (images === undefined || files.length === 0) return;
    const already = picked.reduce((sum, each) => sum + each.bytes, 0);
    const { added, others } = await readImages(files, already);
    images.set([...picked, ...added]);
    setRefused(
      others.length === 0
        ? null
        : `Not added: ${others.map((file) => file.name || "a file").join(", ")} (PNG, JPEG, GIF or WebP, up to ${MAX_IMAGE_BYTES / 1024 / 1024} MB a message).`,
    );
  };
  /** Pictures read from the desktop window's clipboard so far, which names the next one. */
  const windowPastes = useRef(0);
  /**
   * Pictures pasted come in; text copied from a page or a program goes in as text, also when a picture of it comes
   * along (a spreadsheet's). The desktop window's engine gives a copied picture as nothing at all, and the files a file
   * manager copied as nothing or as their paths: there the window reads its clipboard (the copied files, else the
   * picture), as the chat's own box does (#2833). Before, Ctrl+V of a picture did nothing in the desktop app.
   */
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>): void => {
    if (images === undefined) return;
    const data = event.clipboardData;
    const files = [...data.files];
    const text = data.getData("text/plain");
    const copied = pastesCopiedFiles(data.getData("text/uri-list"), text);
    if (files.length > 0 && (text === "" || copied)) {
      event.preventDefault();
      void take(files);
      return;
    }
    if (desktopBridge() === null || (text !== "" && !copied)) return;
    event.preventDefault();
    const area = event.currentTarget;
    void (async () => {
      try {
        const read = await readDesktopClipboardFiles(MAX_IMAGE_BYTES);
        if (read !== null && (read.files.length > 0 || read.tooLarge.length > 0)) {
          await take(read.files);
          if (read.tooLarge.length > 0)
            setRefused(
              `Not added: ${read.tooLarge.map((file) => file.name).join(", ")} (up to ${MAX_IMAGE_BYTES / 1024 / 1024} MB a message).`,
            );
          return;
        }
        if (text !== "") {
          // Paths a file manager copied that the window could not read: they go in as the paste would have put them.
          area.focus();
          document.execCommand("insertText", false, text);
          return;
        }
        const picture = await readDesktopClipboardPicture(++windowPastes.current);
        if (picture !== null) await take([picture]);
      } catch (failure) {
        setRefused(
          `Could not paste it: ${failure instanceof Error ? failure.message : String(failure)}`,
        );
      }
    })();
  };
  const onDrop = (event: DragEvent<HTMLFormElement>): void => {
    if (images === undefined || event.dataTransfer.files.length === 0) return;
    event.preventDefault();
    void take([...event.dataTransfer.files]);
  };
  const takeVoice = (spoken: string, andSend: boolean): void => {
    const next = withSpoken(text, spoken);
    setText(next);
    if (andSend) send(next);
    else box.current?.focus({ preventScroll: true });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.nativeEvent.isComposing || isImeEnter(event)) return;
    if (voice.available && matchesHotkey(event.nativeEvent, KEYS.voice.hotkey)) {
      event.preventDefault();
      voice.start();
      return;
    }
    // An on-screen keyboard's Enter adds a line, as the chat's box does (an iPad with its keyboard up included).
    if (event.key !== "Enter" || event.shiftKey || phone || onScreenKeyboard()) return;
    event.preventDefault();
    send(text);
  };
  return (
    <div className="flex flex-col gap-1.5">
      {voice.recordingHere ? (
        <RecordingBar
          session={voice.session}
          snapshot={voice.snapshot}
          phone={phone}
          onText={takeVoice}
          onCancel={() => box.current?.focus({ preventScroll: true })}
          onRecent={() => setRecentOpen(true)}
        />
      ) : (
        // The chat's own box (Composer's `composer-box`, a form as there, which takes dropped images): one card, the text
        // in it without a frame of its own, and the buttons in a row along its foot, Send at the end; it grows with the
        // text up to twelve lines. Send and Enter send; the form's own submit does nothing more.
        <form
          className="composer-box relative rounded-[var(--box-r)] border border-l2 bg-card [--box-r:var(--r-card)] focus-within:border-l4"
          onSubmit={(event) => event.preventDefault()}
          onDragOver={(event) => {
            if (images !== undefined && event.dataTransfer.types.includes("Files"))
              event.preventDefault();
          }}
          onDrop={onDrop}
        >
          <textarea
            ref={box}
            aria-label={label}
            rows={1}
            className={`block w-full resize-none bg-transparent text-t1 outline-none [field-sizing:content] placeholder:truncate placeholder:text-t3 ${phone ? "max-h-[calc(6lh_+_22px)] min-h-[1lh] px-2.5 pt-2.5 pb-1 text-base leading-snug" : "max-h-[min(calc(12lh_+_1rem),35dvh)] min-h-[1lh] px-3 pt-2.5 pb-1 text-[length:var(--host-text-size,0.875rem)] leading-normal"}`}
            placeholder={placeholder}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
          />
          {picked.length > 0 && (
            <ul aria-label="Images to send" className="flex flex-wrap gap-1.5 px-2.5 pb-1">
              {picked.map((each) => (
                <li key={each.id} className="relative">
                  <img
                    src={`data:${each.image.mimeType};base64,${each.image.data}`}
                    alt={each.name}
                    title={each.name}
                    className="size-12 rounded-md border border-l2 object-cover"
                  />
                  <button
                    type="button"
                    aria-label={`Remove ${each.name}`}
                    className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full border border-l2 bg-card text-t2 hover:text-t1"
                    onClick={() => images?.set(picked.filter((other) => other.id !== each.id))}
                  >
                    <X className="size-3" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex min-w-0 items-center gap-1 px-2 pb-2">
            <span className="min-w-0 flex-1 truncate px-1 text-xs text-t3">{hint}</span>
            {images !== undefined && (
              <>
                <input
                  ref={picker}
                  type="file"
                  accept={IMAGE_TYPES.join(",")}
                  multiple
                  hidden
                  onChange={(event) => {
                    void take([...(event.target.files ?? [])]);
                    event.target.value = "";
                  }}
                />
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="text-t3 hover:text-t1 tablet:size-11"
                        aria-label="Add images"
                        onClick={() => picker.current?.click()}
                      />
                    }
                  >
                    <ImagePlus />
                  </TooltipTrigger>
                  <TooltipContent>Add images (or paste or drop them)</TooltipContent>
                </Tooltip>
              </>
            )}
            {voice.available && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="text-t3 hover:text-t1 tablet:size-11"
                      aria-label="Voice input"
                      disabled={voice.recordingElsewhere}
                      onClick={voice.start}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        setRecentOpen(true);
                      }}
                    />
                  }
                >
                  <Mic />
                </TooltipTrigger>
                <TooltipContent>
                  Voice input (Alt+V) · right-click: recent recordings
                </TooltipContent>
              </Tooltip>
            )}
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="icon-sm"
                    className="tablet:size-11"
                    aria-label={sendLabel}
                    disabled={busy || (text.trim() === "" && picked.length === 0)}
                    onClick={() => send(text)}
                  />
                }
              >
                <SendHorizontal />
              </TooltipTrigger>
              <TooltipContent>{sendLabel} (Enter)</TooltipContent>
            </Tooltip>
          </div>
        </form>
      )}
      {refused !== null && (
        <span role="alert" className="text-xs text-bad-ink">
          {refused}
        </span>
      )}
      {voice.available && (
        <RecentRecordings
          client={client}
          open={recentOpen}
          onOpenChange={setRecentOpen}
          onInsert={(spoken) => takeVoice(spoken, false)}
        />
      )}
    </div>
  );
}
