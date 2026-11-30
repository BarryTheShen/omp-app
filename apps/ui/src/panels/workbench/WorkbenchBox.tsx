import type { AppClient } from "@omp-app/client";
import { Mic, SendHorizontal } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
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
 * a recording's Send sends its words at once.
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
}): ReactNode {
  const voice = useVoiceInput(client);
  const [recentOpen, setRecentOpen] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const phone = isPhone();
  // Once it is asked to (it appears for a thread just opened): on a computer only.
  useEffect(() => {
    if (autoFocus && !phone) box.current?.focus({ preventScroll: true });
  }, [autoFocus, phone]);
  const send = (value: string): void => {
    if (value.trim() === "" || busy) return;
    onSend(value);
    // On a computer the box keeps the focus for the next words; a phone's keyboard goes down after a send.
    if (!phone) box.current?.focus({ preventScroll: true });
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
        // The chat's own box (Composer's `composer-box`): one card, the text in it without a frame of its own, and the
        // buttons in a row along its foot, Send at the end; it grows with the text up to twelve lines.
        <div className="composer-box relative rounded-[var(--box-r)] border border-l2 bg-card [--box-r:var(--r-card)] focus-within:border-l4">
          <textarea
            ref={box}
            aria-label={label}
            rows={1}
            className={`block w-full resize-none bg-transparent text-t1 outline-none [field-sizing:content] placeholder:truncate placeholder:text-t3 ${phone ? "max-h-[calc(6lh_+_22px)] min-h-[1lh] px-2.5 pt-2.5 pb-1 text-base leading-snug" : "max-h-[min(calc(12lh_+_1rem),35dvh)] min-h-[1lh] px-3 pt-2.5 pb-1 text-[length:var(--host-text-size,0.875rem)] leading-normal"}`}
            placeholder={placeholder}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
          />
          <div className="flex min-w-0 items-center gap-1 px-2 pb-2">
            <span className="min-w-0 flex-1 truncate px-1 text-xs text-t3">{hint}</span>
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
                    disabled={busy || text.trim() === ""}
                    onClick={() => send(text)}
                  />
                }
              >
                <SendHorizontal />
              </TooltipTrigger>
              <TooltipContent>{sendLabel} (Enter)</TooltipContent>
            </Tooltip>
          </div>
        </div>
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
