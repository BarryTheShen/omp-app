import { History, KeyRound, Mic, Paperclip, Pause, Play, Plus, Zap } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PHONE_BOX_KEY } from "./phoneBoxKey";

/** A row of the ＋ sheet: a finger's 44 pt, its icon and words from the left. */
export const SHEET_ROW = "h-11 w-full justify-start gap-3 px-3 text-base text-t1";

/**
 * The phone's ＋ beside the message box (#2837): one sheet for what the box does besides typing, so nothing comes up
 * between the box and the keyboard. Pause or Resume while omp works or the chat is paused, Photo or file (the
 * device's picker: the photo library, the camera, Files), a secret (omp's Hide Secrets: its placeholder goes in the
 * message), the quick prompts, Queue for later once words are typed (#14), then the box's settings (model, thinking,
 * plan mode, goal); Queue for later's sheet and the settings' menus
 * open over it. Its open state is the box's: the model menu opened from elsewhere opens the sheet, where the model's
 * chip is.
 */
export function PlusMenu({
  open,
  onOpenChange,
  settings,
  closed,
  onAttach,
  onAddSecret,
  onQuickPrompts,
  pause,
  queueLater,
  voice,
  tour,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The chat's setting chips, as its box draws them on a desktop; none in a thread's box. */
  readonly settings?: ReactNode;
  /** The chat could not be opened: nothing can be attached. */
  readonly closed: boolean;
  /** Opens the device's picker; within the tap, as iOS asks. */
  readonly onAttach: () => void;
  /** Opens "Add a secret", whose placeholder goes into the message; none where nothing would put the value back. */
  readonly onAddSecret?: (() => void) | undefined;
  /** Opens the quick panel in the keyboard's place. */
  readonly onQuickPrompts: () => void;
  /** Pause or Resume: shown while omp works or the chat is paused. */
  readonly pause?: { readonly paused: boolean; readonly onPress: () => void };
  /** Queue for later's row (#14), whose own sheet opens over this one; once words are typed. */
  readonly queueLater?: ReactNode;
  /** Voice input's rows, when it is on: start a recording, or open the recent ones. */
  readonly voice?: { readonly onStart: () => void; readonly onRecent: () => void };
  /** The rows carry their names for a tour's steps: the chat's box alone, as a page has one of each. */
  readonly tour: boolean;
}): ReactNode {
  /** A row's action closes the sheet first: what it opens takes the screen. */
  const act = (run: () => void) => () => {
    onOpenChange(false);
    run();
  };
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={`${PHONE_BOX_KEY} text-t2`}
            aria-label="More"
            data-tour={tour ? "plus" : undefined}
          />
        }
      >
        <Plus />
      </PopoverTrigger>
      <PopoverContent
        data-tour={tour ? "plus-sheet" : undefined}
        side="top"
        align="start"
        className="gap-0 p-1.5"
      >
        {pause !== undefined && (
          <Row
            label={pause.paused ? "Resume" : "Pause"}
            icon={pause.paused ? <Play /> : <Pause />}
            onPress={act(pause.onPress)}
          />
        )}
        <Row
          label="Photo or file"
          icon={<Paperclip />}
          tour={tour ? "attach-files" : undefined}
          disabled={closed}
          onPress={act(onAttach)}
        />
        {onAddSecret !== undefined && (
          <Row
            label="Secret"
            icon={<KeyRound />}
            tour={tour ? "add-secret" : undefined}
            onPress={act(onAddSecret)}
          />
        )}
        <Row label="Quick prompts" icon={<Zap />} onPress={act(onQuickPrompts)} />
        {voice !== undefined && (
          <>
            <Row
              label="Voice input"
              icon={<Mic />}
              tour={tour ? "voice-input" : undefined}
              onPress={act(voice.onStart)}
            />
            <Row label="Recent recordings" icon={<History />} onPress={act(voice.onRecent)} />
          </>
        )}
        {queueLater}
        {settings !== undefined && (
          <fieldset
            aria-label="This chat"
            className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5 border-t border-l2 px-1 pt-2 [&_button]:min-h-11"
          >
            {settings}
          </fieldset>
        )}
      </PopoverContent>
    </Popover>
  );
}

function Row({
  label,
  icon,
  tour,
  disabled,
  onPress,
}: {
  readonly label: string;
  readonly icon: ReactNode;
  /** The row's name for a tour step. */
  readonly tour?: string | undefined;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}): ReactNode {
  return (
    <Button
      type="button"
      variant="ghost"
      className={SHEET_ROW}
      data-tour={tour}
      disabled={disabled}
      onClick={onPress}
    >
      {icon}
      {label}
    </Button>
  );
}
