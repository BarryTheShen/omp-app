import type { AppClient } from "@omp-app/client";
import {
  type ThreadId,
  WAKE_UP_TEXT_MAX,
  WAKE_UPS_MAX,
  type WakeUp,
  type WakeUpId,
} from "@omp-app/contracts";
import { AlarmClock, Plus } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useMinute } from "../panels/workbench/threads";
import { useTyped } from "../standing/typed";
import { WakeRow, WakeTime } from "../standing/WakeParts";
import { Field } from "../standing/Wakes";
import { zoneHere } from "../standing/words";
import { removeWakeUp, setWakeUp, useWakeUps } from "./useWakeUps";
import {
  WAKE_UPS,
  type WakeUpTyped,
  wakeUpLine,
  wakeUpOf,
  wakeUpTime,
  wakeUpTurned,
  wakeUpTyped,
} from "./words";

/** One chat's wake-ups, from its menu. */
export function WakeUpsDialog({
  client,
  chat,
  title,
  open,
  onOpenChange,
}: {
  readonly client: AppClient;
  readonly chat: ThreadId;
  /** The chat's name. */
  readonly title: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}): ReactNode {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <DialogContent className="grid-rows-[auto_minmax(0,1fr)] sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{WAKE_UPS.title}</DialogTitle>
            <DialogDescription>{WAKE_UPS.aboutChat}</DialogDescription>
          </DialogHeader>
          <div className="-mx-4 -mb-4 flex min-h-0 flex-col gap-3 overflow-y-auto px-4 pb-4">
            <h3 className="truncate text-sm font-medium text-t1">{title}</h3>
            {/* Another chat shown under the open dialog: what is typed here is this one's. */}
            <OfChat key={chat} client={client} chat={chat} />
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}

function OfChat({
  client,
  chat,
}: {
  readonly client: AppClient;
  readonly chat: ThreadId;
}): ReactNode {
  const { wakeUps, unread } = useWakeUps(client, "chat");
  if (wakeUps === null)
    return (
      <p role={unread === null ? "status" : "alert"} className="text-[0.8125rem] text-t3">
        {unread ?? "Reading…"}
      </p>
    );
  const its = wakeUps.filter((each) => each.chat === chat);
  return <WakeUps client={client} chat={chat} its={its} />;
}

/** A chat's wake-ups, each with a switch; a form to add one or change it. */
export function WakeUps({
  client,
  chat,
  its,
}: {
  readonly client: AppClient;
  readonly chat: ThreadId;
  readonly its: readonly WakeUp[];
}): ReactNode {
  /** The form that is open: of a new one, or of the one with this id. */
  const [open, setForm] = useTyped<{ readonly of: WakeUpId | null; readonly typed: WakeUpTyped }>(
    `wake-ups:${chat}`,
  );
  // Taken away meanwhile, on another device or by the chat: its form goes with it.
  const form =
    open === null || open.of === null || its.some(({ id }) => id === open.of) ? open : null;
  const [problem, setProblem] = useState<string | null>(null);
  const now = useMinute();
  /**
   * The form is taller than a row: opened by a press it reached below the page's end, and what it changed stood above the
   * page's top once it was shut. What takes the other's place comes in sight.
   */
  const placed = useRef<WakeUpId | "new" | null>(null);
  const put = (next: NonNullable<typeof form> | null): void => {
    placed.current = (next ?? form)?.of ?? "new";
    setForm(next);
  };
  const comes =
    (of: WakeUpId | "new") =>
    (place: HTMLElement | null): void => {
      if (place === null || placed.current !== of) return;
      placed.current = null;
      place.scrollIntoView({ block: "nearest" });
    };
  const act = (sent: Promise<null>): Promise<void> => {
    setProblem(null);
    return sent.then(
      () => undefined,
      (failure: unknown) =>
        setProblem(failure instanceof Error ? failure.message : String(failure)),
    );
  };
  const formOf = ({ of, typed }: NonNullable<typeof form>): ReactNode => (
    <WakeUpForm
      isNew={of === null}
      typed={typed}
      onType={(next) => setForm({ of, typed: next })}
      onCancel={() => put(null)}
      onSave={async () => {
        const asked = wakeUpOf(typed, chat);
        if (typeof asked === "string") throw new Error(asked);
        await setWakeUp(client, asked);
        // Another one's form may be open by now, with what is being written in it.
        setForm((now) => {
          if (now?.of !== of) return now;
          placed.current = of ?? "new";
          return null;
        });
      }}
    />
  );
  return (
    <div className="flex flex-col gap-2">
      {its.length === 0 && form === null && (
        <p className="text-[0.8125rem] text-t3">{WAKE_UPS.none}</p>
      )}
      {its.length > 0 && (
        <ul aria-label={WAKE_UPS.title} className="flex flex-col gap-2">
          {its.map((wakeUp) =>
            form?.of === wakeUp.id ? (
              <li key={wakeUp.id} ref={comes(wakeUp.id)}>
                {formOf(form)}
              </li>
            ) : (
              <WakeRow
                key={wakeUp.id}
                ref={comes(wakeUp.id)}
                icon={AlarmClock}
                words={wakeUpTime(wakeUp)}
                text={wakeUp.text}
                line={wakeUpLine(wakeUp, now)}
                failing={wakeUp.problem ?? undefined}
                on={wakeUp.on}
                onTurn={(on) => act(setWakeUp(client, wakeUpTurned(wakeUp, on)))}
                onChange={() => put({ of: wakeUp.id, typed: wakeUpTyped(wakeUp) })}
                onRemove={() => void act(removeWakeUp(client, wakeUp.id))}
              />
            ),
          )}
        </ul>
      )}
      {form?.of === null && <div ref={comes("new")}>{formOf(form)}</div>}
      {form === null && its.length < WAKE_UPS_MAX && (
        <Button
          // The one just added stands over it.
          ref={comes("new")}
          variant="secondary"
          className="scroll-mt-24 self-start max-sm:h-11 tablet:h-11"
          onClick={() => put({ of: null, typed: wakeUpTyped() })}
        >
          <Plus />
          {WAKE_UPS.add}
        </Button>
      )}
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
    </div>
  );
}

function WakeUpForm({
  isNew,
  typed,
  onType,
  onSave,
  onCancel,
}: {
  readonly isNew: boolean;
  readonly typed: WakeUpTyped;
  readonly onType: (typed: WakeUpTyped) => void;
  /** Rejects with what is missing, or with the server's reason. */
  readonly onSave: () => Promise<void>;
  readonly onCancel: () => void;
}): ReactNode {
  const id = useId();
  const [problem, setProblem] = useState<string | null>(null);
  const type = (part: Partial<WakeUpTyped>): void => {
    setProblem(null);
    onType({ ...typed, ...part });
  };
  const [saving, setSaving] = useState(false);
  const title = isNew ? WAKE_UPS.add : WAKE_UPS.change;
  const save = async (): Promise<void> => {
    setProblem(null);
    setSaving(true);
    try {
      await onSave();
    } catch (failure) {
      setProblem(failure instanceof Error ? failure.message : String(failure));
      setSaving(false);
    }
  };
  return (
    <form
      aria-label={title}
      className="flex flex-col gap-3 rounded-lg border border-l2 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h4 className="text-[0.8125rem] font-medium text-t1">{title}</h4>
      <WakeTime days={typed.days} at={typed.at} zone={typed.zone} onType={type} />
      {typed.zone !== zoneHere() && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start max-sm:h-11 tablet:h-11"
          onClick={() => type({ zone: zoneHere() })}
        >
          {WAKE_UPS.zoneHere}
        </Button>
      )}
      <Field id={id} label={WAKE_UPS.text}>
        <Textarea
          id={id}
          rows={3}
          maxLength={WAKE_UP_TEXT_MAX}
          value={typed.text}
          onChange={(event) => type({ text: event.target.value })}
        />
      </Field>
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving}>
          {isNew ? "Add" : "Save"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
