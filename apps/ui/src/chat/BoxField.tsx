import { type ClipboardEvent, type KeyboardEvent, type ReactNode, useRef } from "react";
import {
  desktopBridge,
  readDesktopClipboardFiles,
  readDesktopClipboardPicture,
} from "../desktop/bridge";
import { MAX_FILE_BYTES, pastesCopiedFiles } from "./attachedFiles";
import { marked } from "./boxMarks";
import { keepWhole, snapSelection, tokensIn } from "./boxTokens";
import { tooLargeText } from "./useBoxFiles";
import type { MessageBoxState } from "./useMessageBox";

/**
 * Text longer than this goes in as a file: in the message it is read again with everything written later, and the box
 * itself slows down under it. A page of text is about 3,000 characters.
 */
const LONG_PASTE = 50_000;

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Puts text at the box's caret as a paste does, so that it can be undone. */
function insertText(field: HTMLTextAreaElement, text: string): boolean {
  field.focus();
  return document.execCommand("insertText", false, text);
}

/**
 * The text of a message box, with the references in it (`boxTokens.ts`) as chips behind it: the same text, font, padding
 * and wrapping, its letters clear, each reference marked; it scrolls with the box.
 */
export function BoxField({
  box,
  label,
  placeholder,
  phone,
  live,
  className = "",
  onTyped,
  onFocus,
  onKeyDown,
}: {
  readonly box: MessageBoxState;
  readonly label: string;
  readonly placeholder: string;
  readonly phone: boolean;
  /** Only said on the box (`data-live`): a box that changed with it moved under the hand. */
  readonly live?: boolean | undefined;
  readonly className?: string;
  readonly onTyped?: (() => void) | undefined;
  readonly onFocus: () => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
}): ReactNode {
  const { text: words, files, setProblem } = box;
  const { text } = words;
  const marksRef = useRef<HTMLDivElement>(null);
  /** Where the caret was before it last moved: an arrow that lands inside a reference goes on past it. */
  const lastCaret = useRef<number | null>(null);
  /** Pictures read from the desktop window's clipboard so far, which names the next one. */
  const windowPastes = useRef(0);
  const marks = tokensIn(text, words.mentions());
  /** The text's face, size, padding and line height: the box's, and the same for the chips behind it. */
  const face = phone
    ? "px-2 py-[11px] text-[length:var(--host-text-size,1rem)] leading-snug"
    : "px-3.5 pt-3 pb-1 text-[length:var(--host-text-size,0.875rem)] leading-normal";

  /**
   * A paste the desktop window's engine left without what was copied (#2833): it gives a copied picture as nothing at
   * all, and the files a file manager copied as nothing or as their paths. The window reads its clipboard: the copied
   * files, else the picture. With neither, the text it gave goes in as the paste would have put it. A desktop app too old
   * to read files reads the picture only.
   */
  const pasteFromWindow = async (field: HTMLTextAreaElement, pasted: string): Promise<void> => {
    let read: Awaited<ReturnType<typeof readDesktopClipboardFiles>> = null;
    try {
      read = await readDesktopClipboardFiles(MAX_FILE_BYTES);
    } catch (failure) {
      if (pasted !== "") {
        insertText(field, pasted);
        setProblem(`Could not paste the copied file: ${errorText(failure)}`);
        return;
      }
    }
    if (read !== null && (read.files.length > 0 || read.tooLarge.length > 0)) {
      if (read.files.length > 0) files.add(read.files);
      const [large] = read.tooLarge;
      if (large !== undefined) setProblem(tooLargeText(large.name, large.size));
      return;
    }
    if (pasted !== "") {
      insertText(field, pasted);
      return;
    }
    try {
      const file = await readDesktopClipboardPicture(++windowPastes.current);
      if (file !== null) files.add([file]);
    } catch (failure) {
      setProblem(`Could not paste the picture: ${errorText(failure)}`);
    }
  };
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>): void => {
    const data = event.clipboardData;
    const given = [...data.files];
    const pasted = data.getData("text/plain");
    // A file manager's copy: its files' addresses, and their paths as text (#2833). Text copied from a page or a program
    // goes in as text, as before, also when a picture of it comes along (a spreadsheet's).
    const copied = pastesCopiedFiles(data.getData("text/uri-list"), pasted);
    if (given.length > 0 && (pasted === "" || copied)) {
      event.preventDefault();
      files.add(given);
      return;
    }
    if (!copied && box.takesFiles && pasted.length > LONG_PASTE) {
      event.preventDefault();
      files.add([new File([pasted], "pasted-text.txt", { type: "text/plain" })]);
      return;
    }
    if (desktopBridge() === null || (pasted !== "" && !copied)) return;
    event.preventDefault();
    void pasteFromWindow(event.currentTarget, pasted);
  };

  return (
    <div className={`relative w-full ${className}`}>
      {marks.length > 0 && (
        <div
          ref={marksRef}
          data-box-marks
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 overflow-y-auto whitespace-pre-wrap break-words text-transparent ${face}`}
        >
          {marked(text, marks)}
        </div>
      )}
      <textarea
        ref={words.field}
        // Six lines at most on a phone, twelve on a computer, each plus its padding: a full box shows whole lines. A
        // computer's also leaves its buttons in a short window (35% of it at most). A phone's empty box keeps its
        // placeholder (the model's name) on one line: WebKit ignores `white-space` on `::placeholder`, so a long name
        // wrapped and was cut by the box; it takes `placeholder-shown` instead. As `pre`, never `nowrap`: with that,
        // WebKit swallows the first letter typed into a box that was just emptied of more than one line.
        className={`relative block w-full resize-none bg-transparent text-t1 outline-none [field-sizing:content] placeholder:text-t3 ${face} ${phone ? "max-h-[calc(6lh_+_22px)] min-h-[1lh] min-w-0 placeholder:truncate placeholder-shown:overflow-hidden placeholder-shown:text-ellipsis placeholder-shown:whitespace-pre" : "max-h-[min(calc(12lh_+_1rem),35dvh)] min-h-[2lh]"}`}
        aria-label={label}
        data-live={live}
        placeholder={placeholder}
        value={text}
        rows={phone ? 1 : 2}
        onFocus={onFocus}
        onChange={(event) => {
          setProblem(null);
          onTyped?.();
          const area = event.target;
          // An edit that touched part of a reference takes it whole (an input method's word in the making is left to
          // finish first). A picture stays as omp keeps it: one whose name is gone is left out of the message when the
          // text names others.
          const kept = (event.nativeEvent as InputEvent).isComposing
            ? null
            : keepWhole(
                words.now(),
                area.value,
                area.selectionStart,
                tokensIn(words.now(), words.mentions()),
              );
          if (kept !== null) {
            words.put(kept);
            return;
          }
          words.change(area.value);
          words.setCaret(area.selectionStart);
        }}
        onSelect={(event) => {
          // The caret never rests inside a reference, and a selection takes one whole or not at all.
          const area = event.currentTarget;
          const { selectionStart: start, selectionEnd: end } = area;
          const snapped = snapSelection(
            start,
            end,
            tokensIn(area.value, words.mentions()),
            lastCaret.current,
          );
          if (snapped.start !== start || snapped.end !== end)
            area.setSelectionRange(snapped.start, snapped.end, area.selectionDirection);
          lastCaret.current = area.selectionDirection === "backward" ? snapped.start : snapped.end;
          words.setCaret(snapped.start);
        }}
        onScroll={(event) => {
          if (marksRef.current !== null) marksRef.current.scrollTop = event.currentTarget.scrollTop;
        }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
      />
    </div>
  );
}
