import { Check, ChevronRight } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { CONFETTI_S, confetti, pieceAt } from "./confetti";
import { endWords, type Round, thingsToDo } from "./round";

/** The end of a round (`QuestionRound.tsx`): "All done", how many there were and how long they took, and paper falling. */
export function RoundEnd({
  round,
  oneChat,
  toDo,
  onToDo,
  onDone,
}: {
  readonly round: Round;
  /** It asked one chat's questions. */
  readonly oneChat: boolean;
  /** How many things the person has to do themselves are left. */
  readonly toDo: number;
  readonly onToDo: () => void;
  readonly onDone: () => void;
}): ReactNode {
  const { cheer, paper, title, line, away } = endWords(round, oneChat);
  const done = useRef<HTMLButtonElement>(null);
  useEffect(() => done.current?.focus({ preventScroll: true }), []);
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 overflow-y-auto p-6 text-center">
        {cheer && (
          <span className="mb-3 grid size-20 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground duration-300 animate-in zoom-in-50">
            <Check aria-hidden className="size-10" />
          </span>
        )}
        <h3 className={`text-2xl font-semibold ${cheer ? "text-t1" : "text-t2"}`}>{title}</h3>
        {line !== null && <p className="text-sm text-t2">{line}</p>}
        {away !== null && <p className="text-sm text-t3">{away}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t border-l2 px-3 py-2">
        {toDo > 0 && (
          <Button variant="ghost" className="text-t2 max-sm:h-11 tablet:h-11" onClick={onToDo}>
            {thingsToDo(toDo)}
            <ChevronRight aria-hidden />
          </Button>
        )}
        <span className="flex-1" />
        <Button
          ref={done}
          data-round-focus=""
          className="px-5 max-sm:h-11 tablet:h-11"
          onClick={onDone}
        >
          Done
        </Button>
      </div>
      {paper && <Confetti />}
    </>
  );
}

/** The colours of the paper: the theme's own, and three warm ones. */
const THEME = ["--accent-ink", "--warn", "--bad"];
const WARM = ["#ffb35c", "#ff8a65", "#ffd76a"];

/** The paper, over the whole window; it takes no press, and there is none for who wants no motion. */
function Confetti(): ReactNode {
  const place = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = place.current;
    const paint = canvas?.getContext("2d") ?? null;
    if (canvas === null || paint === null) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const { clientWidth: width, clientHeight: height } = canvas;
    canvas.width = width * devicePixelRatio;
    canvas.height = height * devicePixelRatio;
    const look = getComputedStyle(canvas);
    const colors = THEME.map((name) => look.getPropertyValue(name).trim()).filter(Boolean);
    const pieces = confetti({ width, height }, [...colors, ...WARM]);
    let began: number | null = null;
    let frame = 0;
    const draw = (now: number): void => {
      began ??= now;
      const time = (now - began) / 1_000;
      paint.setTransform(1, 0, 0, 1, 0, 0);
      paint.clearRect(0, 0, canvas.width, canvas.height);
      if (time > CONFETTI_S) return;
      for (const piece of pieces) {
        const at = pieceAt(piece, time);
        const turn = (at.turn * Math.PI) / 180;
        const [cos, sin] = [Math.cos(turn) * devicePixelRatio, Math.sin(turn) * devicePixelRatio];
        paint.globalAlpha = at.opacity;
        paint.fillStyle = piece.color;
        // About its own middle: turned, and as tall as it stands to the eye.
        paint.setTransform(
          cos,
          sin,
          -sin * at.flip,
          cos * at.flip,
          (at.x + piece.width / 2) * devicePixelRatio,
          (at.y + piece.height / 2) * devicePixelRatio,
        );
        paint.fillRect(-piece.width / 2, -piece.height / 2, piece.width, piece.height);
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <canvas ref={place} aria-hidden className="pointer-events-none absolute inset-0 size-full" />
  );
}
