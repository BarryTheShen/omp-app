import {
  AGENT_WAKE_TEXT_MAX,
  AGENT_WAKES_MAX,
  type Agent,
  type AgentWake,
  type AgentWakeKind,
} from "@omp-app/contracts";
import {
  CalendarClock,
  CircleDot,
  type LucideIcon,
  MessageSquare,
  Pencil,
  Plus,
  SquareTerminal,
  Trash2,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { TimeOfDay } from "../chat/WhenPicker";
import { usePhone } from "../phone";
import {
  kindsToAdd,
  WAKE_HINTS,
  WAKE_TEXT_LABELS,
  WAKE_TITLES,
  type WakeTyped,
  wakeCommand,
  wakeOf,
  wakeTyped,
  withWake,
} from "./forms";
import { useTyped } from "./typed";
import { clockWords, WEEK, wakeWords, zoneHere } from "./words";

const ICONS: Readonly<Record<AgentWakeKind, LucideIcon>> = {
  time: CalendarClock,
  issue: CircleDot,
  program: SquareTerminal,
  chat: MessageSquare,
};

const two = (value: number): string => String(value).padStart(2, "0");

/** What wakes an agent, as its page lists it: each with a switch; a form to add one or change it. */
export function Wakes({
  agent,
  problems,
  change,
}: {
  readonly agent: Agent;
  /** What wakes it but cannot just now, by the wake's id. */
  readonly problems: Readonly<Record<string, string>>;
  /** Changes the list of them; rejects with the server's reason. */
  readonly change: (on: string, how: (wakes: Agent["wakes"]) => Agent["wakes"]) => Promise<void>;
}): ReactNode {
  /** The form that is open: a new one of this kind, or the one with this id. */
  const [open, setForm] = useTyped<{
    readonly kind: AgentWakeKind;
    readonly id?: string;
    readonly typed: WakeTyped;
  }>(`wake:${agent.id}`);
  // Taken away meanwhile, on another device: its form goes with it.
  const form = open?.id === undefined || agent.wakes.some(({ id }) => id === open.id) ? open : null;
  const [problem, setProblem] = useState<string | null>(null);
  const act = (on: string, how: (wakes: Agent["wakes"]) => Agent["wakes"]): Promise<void> => {
    setProblem(null);
    return change(on, how).catch((failure: unknown) => {
      setProblem(failure instanceof Error ? failure.message : String(failure));
    });
  };
  const formOf = (now: NonNullable<typeof form>, wake?: AgentWake): ReactNode => (
    <WakeForm
      agent={agent}
      kind={now.kind}
      {...(wake === undefined ? {} : { wake })}
      typed={now.typed}
      onType={(typed) => setForm({ ...now, typed })}
      onCancel={() => setForm(null)}
      onSave={async (next) => {
        await change(`wake:${next.id}`, (wakes) => withWake(wakes, next));
        setForm(null);
      }}
    />
  );
  return (
    <div className="flex flex-col gap-2">
      {agent.wakes.length === 0 && form === null && (
        <p className="text-[0.8125rem] text-t3">Nothing yet: it works when you give it a job.</p>
      )}
      {agent.wakes.length > 0 && (
        <ul aria-label="What wakes it" className="flex flex-col gap-2">
          {agent.wakes.map((wake) => {
            if (form?.id === wake.id) return <li key={wake.id}>{formOf(form, wake)}</li>;
            const Icon = ICONS[wake.kind];
            const words = wakeWords(wake);
            const failing = problems[wake.id];
            return (
              <li
                key={wake.id}
                className="flex items-start gap-2 rounded-lg border border-l2 py-1.5 pr-1.5 pl-3"
              >
                <Icon aria-hidden="true" className="mt-1.5 size-4 shrink-0 text-t3" />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-1">
                  <span className="text-[0.8125rem] break-words text-t1">{words}</span>
                  {wake.text !== "" && (
                    <span className="line-clamp-2 text-xs whitespace-pre-wrap text-t3">
                      {wake.text}
                    </span>
                  )}
                  {failing !== undefined && (
                    <span className="text-xs text-warn-ink">{failing}</span>
                  )}
                </div>
                <div className="flex h-8 shrink-0 items-center gap-1">
                  <Switch
                    size="sm"
                    aria-label={words}
                    checked={wake.on}
                    onCheckedChange={(on) =>
                      act(`wake:${wake.id}`, (wakes) =>
                        wakes.map((each) => (each.id === wake.id ? { ...each, on } : each)),
                      )
                    }
                  />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="text-t3 hover:text-t1 max-sm:size-11 tablet:size-11"
                    aria-label={`Change: ${words}`}
                    onClick={() =>
                      setForm({ kind: wake.kind, id: wake.id, typed: wakeTyped(wake) })
                    }
                  >
                    <Pencil />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="text-t3 hover:text-t1 max-sm:size-11 tablet:size-11"
                    aria-label={`Remove: ${words}`}
                    onClick={() =>
                      void act(`wake:${wake.id}`, (wakes) =>
                        wakes.filter((each) => each.id !== wake.id),
                      )
                    }
                  >
                    <Trash2 />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {form !== null && form.id === undefined && formOf(form)}
      {form === null && agent.wakes.length < AGENT_WAKES_MAX && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="secondary" className="self-start max-sm:h-11 tablet:h-11" />}
          >
            <Plus />
            Add
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-auto">
            {kindsToAdd(agent.wakes).map(({ kind, label }) => {
              const Icon = ICONS[kind];
              return (
                <DropdownMenuItem key={kind} onClick={() => setForm({ kind, typed: wakeTyped() })}>
                  <Icon />
                  {label}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
    </div>
  );
}

/** The form of one wake: a new one, or one that is there. */
function WakeForm({
  agent,
  kind,
  wake,
  typed,
  onType,
  onSave,
  onCancel,
}: {
  readonly agent: Agent;
  readonly kind: AgentWakeKind;
  readonly wake?: AgentWake;
  readonly typed: WakeTyped;
  readonly onType: (typed: WakeTyped) => void;
  readonly onSave: (wake: AgentWake) => Promise<void>;
  readonly onCancel: () => void;
}): ReactNode {
  const ids = useId();
  const phone = usePhone();
  const zone = wake?.kind === "time" ? wake.zone : zoneHere();
  const type = (part: Partial<WakeTyped>): void => onType({ ...typed, ...part });
  const { days, at } = typed;
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async (): Promise<void> => {
    const next = wakeOf(kind, typed, agent.wakes, wake);
    if (typeof next === "string") {
      setProblem(next);
      return;
    }
    setProblem(null);
    setSaving(true);
    try {
      await onSave(next);
    } catch (failure) {
      setProblem(failure instanceof Error ? failure.message : String(failure));
      setSaving(false);
    }
  };
  const [hour = 9, minute = 0] = at.split(":").map(Number);
  return (
    <form
      aria-label={WAKE_TITLES[kind]}
      className="flex flex-col gap-3 rounded-lg border border-l2 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h4 className="text-[0.8125rem] font-medium text-t1">{WAKE_TITLES[kind]}</h4>
      {kind === "time" && (
        <>
          <ToggleGroup
            multiple
            aria-label="Days"
            className="flex-wrap"
            value={days.map(String)}
            onValueChange={(next: string[]) => type({ days: next.map(Number) })}
          >
            {WEEK.map(({ day, name: short }) => (
              <ToggleGroupItem
                key={day}
                value={String(day)}
                size="sm"
                className={phone ? "h-11 min-w-11" : ""}
              >
                {short}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <div className="flex w-72 max-w-full flex-col gap-2">
            <TimeOfDay
              hour={hour}
              minute={minute}
              phone={phone}
              onChange={(nextHour, nextMinute) =>
                type({ at: `${two(nextHour)}:${two(nextMinute)}` })
              }
            />
            <p role="status" className="text-center text-xs text-t2">
              {clockWords(at)}
              {zone === zoneHere() ? "" : `, ${zone}`}
            </p>
          </div>
        </>
      )}
      {kind === "issue" && (
        <>
          <Field id={`${ids}-repo`} label="Repository">
            <Input
              id={`${ids}-repo`}
              value={typed.repo}
              placeholder="owner/name"
              spellCheck={false}
              autoCapitalize="none"
              onChange={(event) => type({ repo: event.target.value })}
            />
          </Field>
          <Field id={`${ids}-by`} label="Whose issues" hint={WAKE_HINTS.by}>
            <Input
              id={`${ids}-by`}
              value={typed.by}
              spellCheck={false}
              autoCapitalize="none"
              onChange={(event) => type({ by: event.target.value })}
            />
          </Field>
          <Field id={`${ids}-label`} label="Only with this label (may stay empty)">
            <Input
              id={`${ids}-label`}
              value={typed.label}
              maxLength={50}
              onChange={(event) => type({ label: event.target.value })}
            />
          </Field>
        </>
      )}
      {kind === "program" && (
        <Field id={`${ids}-name`} label="The program's name" hint={WAKE_HINTS.program}>
          <Input
            id={`${ids}-name`}
            value={typed.name}
            maxLength={32}
            spellCheck={false}
            autoCapitalize="none"
            onChange={(event) => type({ name: event.target.value })}
          />
          <code className="block overflow-x-auto rounded-md bg-l1 px-2 py-1.5 font-mono text-xs whitespace-nowrap text-t2">
            {wakeCommand(agent.id, typed.name)}
          </code>
        </Field>
      )}
      {kind === "chat" && <p className="text-xs text-t3">{WAKE_HINTS.chat}</p>}
      <Field id={`${ids}-text`} label={WAKE_TEXT_LABELS[kind]}>
        <Textarea
          id={`${ids}-text`}
          rows={3}
          maxLength={AGENT_WAKE_TEXT_MAX}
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
          {wake === undefined ? "Add" : "Save"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** A field of a form under its name. */
export function Field({
  id,
  label,
  hint,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs text-t2">
        {label}
      </label>
      {hint !== undefined && <p className="text-xs text-t3">{hint}</p>}
      {children}
    </div>
  );
}
