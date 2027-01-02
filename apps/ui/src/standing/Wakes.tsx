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
  Plus,
  SquareTerminal,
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
import { Textarea } from "@/components/ui/textarea";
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
import { WakeRow, WakeTime } from "./WakeParts";
import { wakeWords, zoneHere } from "./words";

const ICONS: Readonly<Record<AgentWakeKind, LucideIcon>> = {
  time: CalendarClock,
  issue: CircleDot,
  program: SquareTerminal,
  chat: MessageSquare,
};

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
      onCancel={() => setForm(null)}
      onSave={async (next) => {
        await change(`wake:${next.id}`, (wakes) => withWake(wakes, next));
        // Another one's form may be open by now, with what is being written in it.
        setForm((open) => (open?.id === now.id ? null : open));
      }}
    />
  );
  return (
    <div className="flex flex-col gap-2">
      {agent.wakes.length === 0 && form === null && (
        <p className="text-[0.8125rem] text-t3">
          No triggers yet. The agent works when you assign a job.
        </p>
      )}
      {agent.wakes.length > 0 && (
        <ul aria-label="Triggers" className="flex flex-col gap-2">
          {agent.wakes.map((wake) => {
            if (form?.id === wake.id) return <li key={wake.id}>{formOf(form, wake)}</li>;
            return (
              <WakeRow
                key={wake.id}
                icon={ICONS[wake.kind]}
                words={wakeWords(wake)}
                text={wake.text}
                failing={problems[wake.id]}
                on={wake.on}
                onTurn={(on) =>
                  act(`wake:${wake.id}`, (wakes) =>
                    wakes.map((each) => (each.id === wake.id ? { ...each, on } : each)),
                  )
                }
                onChange={() => setForm({ kind: wake.kind, id: wake.id })}
                onRemove={() =>
                  void act(`wake:${wake.id}`, (wakes) =>
                    wakes.filter((each) => each.id !== wake.id),
                  )
                }
              />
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
                <DropdownMenuItem key={kind} onClick={() => setForm({ kind })}>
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
  onSave,
  onCancel,
}: {
  readonly agent: Agent;
  readonly kind: AgentWakeKind;
  readonly wake?: AgentWake;
  readonly onSave: (wake: AgentWake) => Promise<void>;
  readonly onCancel: () => void;
}): ReactNode {
  const ids = useId();
  // Each form's own until it is saved or cancelled, as on the phone: another one's may be opened between.
  const [changed, setTyped] = useTyped<WakeTyped>(`wake:${agent.id}:${wake?.id ?? kind}`);
  const typed = changed ?? wakeTyped(wake);
  const type = (part: Partial<WakeTyped>): void => setTyped({ ...typed, ...part });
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
      setTyped(null);
    } catch (failure) {
      setProblem(failure instanceof Error ? failure.message : String(failure));
      setSaving(false);
    }
  };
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
        <WakeTime
          days={typed.days}
          at={typed.at}
          zone={wake?.kind === "time" ? wake.zone : zoneHere()}
          onType={type}
        />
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
          <Field id={`${ids}-by`} label="Issues opened by" hint={WAKE_HINTS.by}>
            <Input
              id={`${ids}-by`}
              value={typed.by}
              spellCheck={false}
              autoCapitalize="none"
              onChange={(event) => type({ by: event.target.value })}
            />
          </Field>
          <Field id={`${ids}-label`} label="Only with this label (optional)">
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
        <Field id={`${ids}-name`} label="Name of the program" hint={WAKE_HINTS.program}>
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
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setTyped(null);
            onCancel();
          }}
        >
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
