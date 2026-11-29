import type { AppClient } from "@omp-app/client";
import { Mic, SendHorizontal } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isImeEnter } from "../../keys/ime";
import { KEYS } from "../../keys/table";
import { isPhone } from "../../phone";
import { matchesHotkey } from "../../tour/keys";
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
}: {
  readonly client: AppClient;
  readonly label: string;
  readonly placeholder: string;
  readonly text: string;
  readonly setText: (text: string) => void;
  readonly onSend: (text: string) => void;
  readonly busy: boolean;
  readonly sendLabel?: string;
}): ReactNode {
  const voice = useVoiceInput(client);
  const [recentOpen, setRecentOpen] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const phone = isPhone();
  const send = (value: string): void => {
    if (value.trim() === "" || busy) return;
    onSend(value);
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
    if (event.key !== "Enter" || event.shiftKey || phone) return;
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
        <div className="flex items-end gap-1.5">
          <Textarea
            ref={box}
            aria-label={label}
            rows={2}
            className="max-h-[12lh] min-h-[2lh]"
            placeholder={placeholder}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
          />
          <div className="flex shrink-0 flex-col gap-1">
            {voice.available && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="text-t3 hover:text-t1"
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
            <Button
              type="button"
              size="icon-sm"
              aria-label={sendLabel}
              disabled={busy || text.trim() === ""}
              onClick={() => send(text)}
            >
              <SendHorizontal />
            </Button>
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
