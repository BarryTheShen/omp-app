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
import { marked } from "../../chat/boxMarks";
import { keepWhole, snapSelection, tokensIn } from "../../chat/boxTokens";
import { compactImageMarkers, imageMarker, renumberImageMarkers } from "../../chat/imageMarkers";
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
 * recording bar takes the box's place; right-click the mic for recent recordings). With `images`, pictures come in too
 * (pasted, dropped, or **Add images**), each named in the text at the caret by its marker (`[Image #N, WxH]`), shown as
 * a chip and kept whole, as the chat's message box does with the same engine (`imageMarkers.ts`, `boxTokens.ts`,
 * `boxMarks.tsx`); a picture whose marker was deleted is not sent, the others are numbered 1..K again. `onSend` gets
 * the text and pictures to send and the text as typed (a recording's Send sends its words at once).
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
  /** The text to send (its markers numbered as the pictures it takes), those pictures, and the text as it was typed. */
  readonly onSend: (text: string, images: readonly Attachment[], typed: string) => void;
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
  /** Where the caret was last, so a selection snaps over a marker the way it moves. */
  const lastCaret = useRef<number | null>(null);
  const marksRef = useRef<HTMLDivElement>(null);
  /** The text the box shows now: a picture read later puts its marker into what was typed meanwhile. */
  const shown = useRef(text);
  shown.current = text;
  /** Puts the caret at `at` once the box shows `next` (the text is the parent's: it comes back in a later render). */
  const caretLater = (next: string, at: number): void => {
    requestAnimationFrame(() => {
      const area = box.current;
      if (area === null || area.value !== next) return;
      area.setSelectionRange(at, at);
    });
  };
  const send = (value: string): void => {
    if (busy) return;
    // As the chat's message box sends (omp's rule): a picture whose marker was deleted stays behind, the others go
    // numbered 1..K in the text.
    const compacted = compactImageMarkers(value, picked.length);
    const going = compacted.keep.flatMap((place) => picked[place] ?? []);
    if (compacted.text.trim() === "" && going.length === 0) return;
    onSend(compacted.text, going, value);
    // On a computer the box keeps the focus for the next words; a phone's keyboard goes down after a send.
    if (!phone) box.current?.focus({ preventScroll: true });
  };
  /**
   * Pictures in: those a model reads go with the message while they fit, each named at the caret by its marker; the rest
   * are named as refused.
   */
  const take = async (files: readonly File[]): Promise<void> => {
    if (images === undefined || files.length === 0) return;
    const already = picked.reduce((sum, each) => sum + each.bytes, 0);
    const { added, others } = await readImages(files, already);
    if (added.length > 0) {
      const first = picked.length + 1;
      images.set([...picked, ...added]);
      const markers = added.map((picture, index) => imageMarker(first + index, picture.size));
      const now = shown.current;
      const start = box.current?.selectionStart ?? now.length;
      const end = box.current?.selectionEnd ?? start;
      const before = now.slice(0, start);
      const inserted = `${before === "" || /\s$/.test(before) ? "" : " "}${markers.join(" ")} `;
      const next = before + inserted + now.slice(end);
      setText(next);
      caretLater(next, start + inserted.length);
    }
    setRefused(
      others.length === 0
        ? null
        : `Not added: ${others.map((file) => file.name || "a file").join(", ")} (PNG, JPEG, GIF or WebP, up to ${MAX_IMAGE_BYTES / 1024 / 1024} MB a message).`,
    );
  };
  /** Takes the `place`th picture out, and its marker out of the text: the later ones move down by one. */
  const removePicture = (place: number): void => {
    images?.set(picked.filter((_, index) => index !== place));
    const gone = place + 1;
    setText(renumberImageMarkers(text, (n) => (n === gone ? null : n > gone ? n - 1 : n)));
  };
  const marks = tokensIn(text, []);
  // The text's font and padding, the same for the box and the chips drawn behind it.
  const field = phone
    ? "px-2.5 pt-2.5 pb-1 text-base leading-snug"
    : "px-3 pt-2.5 pb-1 text-[length:var(--host-text-size,0.875rem)] leading-normal";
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
  // On a phone the text and the buttons share one row (#147), the buttons at the foot of the text as it grows, and the
  // hint line goes: the placeholder says what the box does. Images being added need the box's full width.
  const oneRow = phone && picked.length === 0;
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
          className={`composer-box relative rounded-[var(--box-r)] border border-l2 bg-card [--box-r:var(--r-card)] focus-within:border-l4 ${oneRow ? "flex items-end" : ""}`}
          onSubmit={(event) => event.preventDefault()}
          onDragOver={(event) => {
            if (images !== undefined && event.dataTransfer.types.includes("Files"))
              event.preventDefault();
          }}
          onDrop={onDrop}
        >
          {/* The markers as chips behind the text, as in the chat's message box: the same text, font, padding and
            wrapping, its letters clear; it scrolls with the box. */}
          <div className={oneRow ? "relative min-w-0 flex-1 self-center" : "relative"}>
            {marks.length > 0 && (
              <div
                ref={marksRef}
                data-box-marks
                aria-hidden="true"
                className={`pointer-events-none absolute inset-0 overflow-y-auto whitespace-pre-wrap break-words text-transparent ${field}`}
              >
                {marked(text, marks)}
              </div>
            )}
            <textarea
              ref={box}
              aria-label={label}
              rows={1}
              className={`relative block w-full resize-none bg-transparent text-t1 outline-none [field-sizing:content] placeholder:truncate placeholder:text-t3 ${field} ${phone ? "max-h-[calc(6lh_+_22px)] min-h-[1lh]" : "max-h-[min(calc(12lh_+_1rem),35dvh)] min-h-[1lh]"}`}
              placeholder={placeholder}
              value={text}
              onChange={(event) => {
                // An edit that touched part of a marker takes it whole (an input method's word in the making is left
                // to finish first), as the chat's message box does.
                const area = event.target;
                const kept = (event.nativeEvent as InputEvent).isComposing
                  ? null
                  : keepWhole(text, area.value, area.selectionStart, marks);
                if (kept === null) {
                  setText(area.value);
                  return;
                }
                setText(kept.text);
                caretLater(kept.text, kept.caret);
              }}
              onSelect={(event) => {
                // The caret never rests inside a marker, and a selection takes one whole or not at all.
                const area = event.currentTarget;
                const { selectionStart: start, selectionEnd: end } = area;
                const snapped = snapSelection(
                  start,
                  end,
                  tokensIn(area.value, []),
                  lastCaret.current,
                );
                if (snapped.start !== start || snapped.end !== end)
                  area.setSelectionRange(snapped.start, snapped.end, area.selectionDirection);
                lastCaret.current =
                  area.selectionDirection === "backward" ? snapped.start : snapped.end;
              }}
              onScroll={(event) => {
                if (marksRef.current !== null)
                  marksRef.current.scrollTop = event.currentTarget.scrollTop;
              }}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
            />
          </div>
          {picked.length > 0 && (
            <ul aria-label="Images to send" className="flex flex-wrap gap-1.5 px-2.5 pb-1">
              {picked.map((each, place) => (
                <li key={each.id} className="relative">
                  <img
                    src={`data:${each.image.mimeType};base64,${each.image.data}`}
                    alt={`#${place + 1}: ${each.name}`}
                    title={`[Image #${place + 1}] ${each.name}`}
                    className="size-12 rounded-md border border-l2 object-cover"
                  />
                  <button
                    type="button"
                    aria-label={`Remove ${each.name}`}
                    className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full border border-l2 bg-card text-t2 hover:text-t1"
                    onClick={() => removePicture(place)}
                  >
                    <X className="size-3" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div
            className={`flex min-w-0 items-center gap-1 ${oneRow ? "shrink-0 px-1 pb-1" : "px-2 pb-2"}`}
          >
            {!oneRow && (
              <span className="min-w-0 flex-1 truncate px-1 text-xs text-t3">{hint}</span>
            )}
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
