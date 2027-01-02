import type { SpeechPiece } from "@omp-app/contracts";
import { ArrowUp, Check, Loader2, Mic, Pause, RotateCcw, X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { barKey, OWN_ENTER } from "./barKeys";
import type { VoiceSession, VoiceSnapshot } from "./session";

/** The level line's bars: their width and the space between, in CSS pixels, and how fast they slide left. */
const BAR_PX = 2.5;
const STEP_PX = 5;
const SLIDE_PX_PER_S = 42;
/** How fast a bar's height follows the voice: up at once, down slowly, as iOS's recording lines do (seconds). */
const RISE_S = 0.03;
const FALL_S = 0.16;

function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** The recording's length now, ticking while the microphone runs. */
function useElapsed(snapshot: VoiceSnapshot): number {
  const [, tick] = useState(0);
  useEffect(() => {
    if (snapshot.since === null) return;
    const timer = setInterval(() => tick((value) => value + 1), 250);
    return () => clearInterval(timer);
  }, [snapshot.since]);
  return snapshot.recordedMs + (snapshot.since === null ? 0 : performance.now() - snapshot.since);
}

/**
 * The level line, as iOS's own recording line: thin round bars that grow out of a middle line, newest at the right,
 * sliding left without a step and fading out at the left edge. Drawn on a canvas every screen frame from the level the
 * microphone hears now (`level`, an analyser ~20 ms behind the voice), never through a render; when the microphone is
 * not running it holds still and greys.
 */
function LevelLine({ level, running }: { level: () => number; running: boolean }): ReactNode {
  const canvas = useRef<HTMLCanvasElement>(null);
  // The heights drawn so far, kept across Pause and Resume.
  const bars = useRef<number[]>([]);
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (element === null || element === undefined || context === null || context === undefined)
      return;
    let envelope = 0;
    let slid = 0;
    let last = performance.now();
    let frame = 0;
    // Its colour is the class's (text-t1 running, text-t4 still), read once: a style read per frame costs a recalc.
    const color = getComputedStyle(element).color;
    const draw = (now: number): void => {
      const seconds = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      const ratio = window.devicePixelRatio || 1;
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (
        element.width !== Math.round(width * ratio) ||
        element.height !== Math.round(height * ratio)
      ) {
        element.width = Math.round(width * ratio);
        element.height = Math.round(height * ratio);
      }
      const room = Math.ceil(width / STEP_PX) + 2;
      if (running) {
        const target = level();
        const pace = target > envelope ? RISE_S : FALL_S;
        envelope += (target - envelope) * (1 - Math.exp(-seconds / pace));
        slid += SLIDE_PX_PER_S * seconds;
        while (slid >= STEP_PX) {
          slid -= STEP_PX;
          bars.current.push(envelope);
        }
        if (bars.current.length > room) bars.current.splice(0, bars.current.length - room);
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      context.fillStyle = color;
      // The newest bar grows in at the right edge as the line slides toward its place.
      const heights = running ? [...bars.current, envelope] : bars.current;
      for (let at = 0; at < heights.length; at++) {
        const x = width - BAR_PX - (heights.length - 1 - at) * STEP_PX - (running ? slid : 0);
        if (x < -BAR_PX) continue;
        const h = Math.max(BAR_PX, (heights[at] ?? 0) * height * 0.94);
        context.beginPath();
        context.roundRect(x, (height - h) / 2, BAR_PX, h, BAR_PX / 2);
        context.fill();
      }
      if (running) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [level, running]);
  return (
    <span aria-hidden="true" className="flex h-7 min-w-0 flex-1">
      <canvas
        ref={canvas}
        data-level-line=""
        className={`size-full [mask-image:linear-gradient(to_right,transparent,black_30%)] ${running ? "text-t1" : "text-t4"}`}
      />
    </span>
  );
}

/** One piece in the text above the bar: its words, a placeholder while it is written, or a failure with Retry. */
function PieceText({
  piece,
  onRetry,
}: {
  readonly piece: SpeechPiece;
  readonly onRetry: (index: number) => void;
}): ReactNode {
  if (piece.state === "done") return piece.text === "" ? null : <span>{piece.text} </span>;
  if (piece.state === "failed")
    return (
      <span className="mx-0.5 inline-flex items-center gap-1 rounded-md border border-bad-ink/40 px-1.5 py-0.5 align-middle text-xs text-bad-ink">
        Could not transcribe {Math.round(piece.ms / 1000)} s
        <button
          type="button"
          {...OWN_ENTER}
          className="inline-flex items-center gap-0.5 underline underline-offset-2"
          onClick={() => onRetry(piece.index)}
        >
          <RotateCcw aria-hidden="true" className="size-3" />
          Retry
        </button>
      </span>
    );
  return (
    <span className="text-t3">
      …<span className="sr-only">being transcribed</span>{" "}
    </span>
  );
}

/**
 * The message box while recording (V259): it takes the box's place at the box's height. Above, the text of each piece
 * as it comes; below, Cancel, Pause, the level line and timer, Send and Done. Pause turns the microphone off and keeps
 * the recording; Resume goes on in it. Done waits for the last pieces' text and puts the whole text into the box; Send
 * sends it at once; while the line or the server lets that wait, Cancel gives the box back. Cancel keeps the recording in
 * Recent recordings. On a phone the row spans the width and Done is a
 * thumb's 56 pt.
 */
export function RecordingBar({
  session,
  snapshot,
  phone,
  onText,
  onCancel,
  onRecent,
}: {
  readonly session: VoiceSession;
  readonly snapshot: VoiceSnapshot;
  readonly phone: boolean;
  /** The recording's text, at Done (`send` false) or Send (`send` true). */
  readonly onText: (text: string, send: boolean) => void;
  readonly onCancel: () => void;
  readonly onRecent: () => void;
}): ReactNode {
  const elapsed = useElapsed(snapshot);
  const running = snapshot.phase === "recording";
  const levelNow = useCallback(() => session.levelNow(), [session]);
  const done = useRef<HTMLButtonElement>(null);
  const textEnd = useRef<HTMLDivElement>(null);
  const [sendAfter, setSendAfter] = useState(false);
  const pieces = snapshot.recording?.pieces ?? [];

  // On a computer the bar takes the keys (Enter is Done, Esc is Cancel); a phone has no keyboard up.
  useEffect(() => {
    if (!phone) done.current?.focus({ preventScroll: true });
  }, [phone]);
  // New text keeps the end in view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls when the pieces change.
  useEffect(() => {
    textEnd.current?.scrollIntoView({ block: "nearest" });
  }, [pieces.length, snapshot.recording]);

  const finish = (send: boolean): void => {
    if (snapshot.phase === "finishing") return;
    setSendAfter(send);
    // In review a part failed and was shown: Done now takes the rest (the part stays in Recent recordings).
    void session.done(snapshot.phase === "review").then((text) => {
      if (text !== null) onText(text, send);
    });
  };
  const cancel = (): void => {
    void session.cancel().then(onCancel);
  };

  const finishing = snapshot.phase === "finishing";
  const paused = snapshot.phase === "paused";
  const status =
    snapshot.phase === "starting"
      ? "Starting the microphone…"
      : paused
        ? "Paused. The microphone is off. Resume to continue the same recording."
        : snapshot.phase === "stopped"
          ? "The microphone stopped because the phone locked or another app used it. Resume to continue."
          : snapshot.phase === "error"
            ? (snapshot.error ?? "Could not start the microphone.")
            : finishing
              ? snapshot.unsent > 0
                ? `Sending the last ${snapshot.unsent === 1 ? "part" : `${snapshot.unsent} parts`}… Saved on this device`
                : "Transcribing the last part…"
              : snapshot.phase === "review"
                ? pieces.some((piece) => piece.state === "failed")
                  ? "A part could not be transcribed. Retry, or select Done to use the rest. The part stays in Recent recordings with its audio."
                  : "Transcribed. Select Done to insert the text."
                : snapshot.unsent > 1
                  ? `${snapshot.unsent} parts saved on this device. They are sent when the connection returns.`
                  : null;
  const pauseOrResume = (): void => {
    if (running) session.pause();
    else if (paused || snapshot.phase === "stopped") void session.resume();
  };

  return (
    // The box's own frame, so the bar sits exactly where the box was. `min-w-0`: a fieldset is never narrower than its
    // content by default, so on a phone the row's buttons pushed Done past the screen's edge.
    <fieldset
      aria-label="Voice input"
      data-tour="voice-bar"
      className="composer-box relative min-w-0 rounded-[var(--box-r)] border border-l4 bg-card [--box-r:var(--r-card)]"
      onKeyDown={(event) => {
        const does = barKey(event);
        if (does === null || (snapshot.phase === "error" && does !== "cancel")) return;
        event.preventDefault();
        if (does === "cancel") cancel();
        else if (does === "pause") pauseOrResume();
        else finish(does === "send");
      }}
    >
      <div
        aria-live="polite"
        className={`overflow-y-auto px-3.5 pt-3 text-t1 ${phone ? "max-h-[40dvh] text-base" : "max-h-[30dvh] text-sm"} leading-normal`}
      >
        {pieces.length === 0 ? (
          <p className="text-t3">
            {running ? "Listening… Text appears when you pause." : (status ?? "\u00a0")}
          </p>
        ) : (
          <p className="break-words whitespace-pre-wrap">
            {pieces.map((piece) => (
              <PieceText
                key={piece.index}
                piece={piece}
                onRetry={(index) => void session.retry(index)}
              />
            ))}
            {running && <span className="text-t3">…</span>}
          </p>
        )}
        <div ref={textEnd} />
      </div>
      {status !== null && pieces.length > 0 && (
        <p
          role="status"
          className={`px-3.5 pt-1 text-xs ${snapshot.phase === "error" ? "text-bad-ink" : "text-t3"}`}
        >
          {status}
        </p>
      )}
      <div className={`flex items-center gap-2 ${phone ? "p-[3px] pt-2" : "px-2 pt-2 pb-2"}`}>
        <Button
          type="button"
          variant="ghost"
          size={phone ? "icon" : "icon-sm"}
          className={`text-t2 hover:text-t1 ${phone ? "size-11" : "tablet:size-11"}`}
          {...OWN_ENTER}
          aria-label={
            finishing
              ? "Back to typing. The text is saved in Recent recordings."
              : "Cancel. The recording stays in Recent recordings."
          }
          title={
            finishing
              ? "Back to typing (Esc). The text is saved in Recent recordings."
              : "Cancel (Esc). The recording stays in Recent recordings."
          }
          onClick={cancel}
        >
          <X />
        </Button>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {running && (
            <Button
              type="button"
              variant="ghost"
              size={phone ? "icon" : "icon-sm"}
              className={`text-t2 hover:text-t1 ${phone ? "size-11" : "tablet:size-11"}`}
              aria-label="Pause"
              title="Pause (P). The microphone turns off. Resume continues the same recording."
              onClick={pauseOrResume}
            >
              <Pause />
            </Button>
          )}
          {paused || snapshot.phase === "stopped" || snapshot.phase === "error" ? (
            paused || snapshot.phase === "stopped" ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={phone ? "h-11" : "tablet:h-11"}
                title="Resume (P). Continue the same recording."
                onClick={pauseOrResume}
              >
                <Mic /> Resume
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  if (snapshot.place !== null) void session.start(snapshot.place);
                }}
              >
                <Mic /> Try again
              </Button>
            )
          ) : (
            <LevelLine level={levelNow} running={running} />
          )}
          <time
            className="flex shrink-0 items-center gap-1.5 text-xs text-t2 tabular-nums"
            title="Recorded"
          >
            {/* iOS's recording dot: red while the microphone is on. */}
            {running && <span aria-hidden className="size-2 animate-pulse rounded-full bg-bad" />}
            {clock(elapsed)}
          </time>
          {!phone && (
            <button
              type="button"
              {...OWN_ENTER}
              className="shrink-0 text-xs text-t3 underline-offset-2 hover:text-t1 hover:underline"
              onClick={onRecent}
            >
              Recent
            </button>
          )}
        </div>
        {/* Done, then Send at the end, the highlighted one: the usual last step is sending. */}
        <Button
          ref={done}
          type="button"
          variant="outline"
          size={phone ? "icon" : "icon-sm"}
          className={`aria-disabled:pointer-events-none aria-disabled:opacity-50 ${phone ? "size-11" : "tablet:size-11"}`}
          aria-label="Done. Insert the text in the message box."
          title="Done (Enter). The text is inserted in the message box."
          onClick={() => finish(false)}
          disabled={finishing || snapshot.phase === "error"}
          focusableWhenDisabled
        >
          {finishing && !sendAfter ? <Loader2 className="animate-spin" /> : <Check />}
        </Button>
        <Button
          type="button"
          variant="default"
          size={phone ? "icon" : "icon-sm"}
          className={`aria-disabled:pointer-events-none aria-disabled:opacity-50 ${phone ? "size-14 rounded-full" : "tablet:size-11"}`}
          {...OWN_ENTER}
          aria-label="Send now"
          title="Send now (Ctrl+Enter). The message is sent when every part is transcribed."
          onClick={() => finish(true)}
          disabled={finishing || snapshot.phase === "error"}
          focusableWhenDisabled
        >
          {finishing && sendAfter ? <Loader2 className="animate-spin" /> : <ArrowUp />}
        </Button>
      </div>
    </fieldset>
  );
}
