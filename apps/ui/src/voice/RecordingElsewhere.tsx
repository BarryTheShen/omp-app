import { X } from "lucide-react";
import { type ReactNode, use } from "react";
import { Button } from "@/components/ui/button";
import { GoToVoiceContext, PLACE_WORDS } from "./place";
import type { VoiceSession, VoiceSnapshot } from "./session";

/**
 * Over a box whose microphone was pressed while the page's one recording belongs to another box: where that is, with the
 * way there, and Stop, which keeps it in Recent recordings and frees the microphone.
 */
export function RecordingElsewhere({
  session,
  snapshot,
  onClose,
}: {
  readonly session: VoiceSession;
  readonly snapshot: VoiceSnapshot;
  readonly onClose: () => void;
}): ReactNode {
  const goTo = use(GoToVoiceContext);
  const { place, phase } = snapshot;
  if (place === null) return null;
  const canGo = goTo !== null && (place.kind !== "chat" || place.threadId !== null);
  return (
    <div
      role="status"
      aria-label="Recording in another place"
      className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-l2 bg-l1 px-2.5 py-1.5 text-xs text-t2"
    >
      <span className="min-w-0 flex-[1_1_12rem]">
        {phase === "recording" || phase === "starting"
          ? "You are recording"
          : "A recording is paused"}{" "}
        in {PLACE_WORDS[place.kind]}.
      </span>
      {canGo && (
        <Button
          type="button"
          size="xs"
          variant="outline"
          className="max-sm:h-11 tablet:h-11"
          onClick={() => {
            onClose();
            goTo(place);
          }}
        >
          Open
        </Button>
      )}
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className="max-sm:h-11 tablet:h-11"
        title="The recording stays in Recent recordings"
        onClick={() => {
          onClose();
          void session.cancel();
        }}
      >
        Stop recording
      </Button>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        className="max-sm:size-11 tablet:size-11"
        aria-label="Close"
        onClick={onClose}
      >
        <X />
      </Button>
    </div>
  );
}
