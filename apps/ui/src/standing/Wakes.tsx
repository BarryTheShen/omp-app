import {
  AGENT_WAKE_TEXT_MAX,
  AGENT_WAKES_MAX,
  type Agent,
  AgentWake,
  type AgentWakeKind,
  agentIdOf,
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
import { clockWords, WAKE_KINDS, WEEK, wakeWords, zoneHere } from "./words";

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
  const [form, setForm] = useState<{ readonly kind: AgentWakeKind; readonly id?: string } | null>(
    null,
  );
  const [problem, setProblem] = useState<string | null>(null);
  const act = (on: string, how: (wakes: Agent["wakes"]) => Agent["wakes"]): Promise<void> => {
    setProblem(null);
    return change(on, how).catch((failure: unknown) => {
      setProblem(failure instanceof Error ? failure.message : String(failure));
    });
  };
  const kinds = WAKE_KINDS.filter(
    ({ kind }) => kind !== "chat" || !agent.wakes.some((wake) => wake.kind === "chat"),
  );
  const formOf = (kind: AgentWakeKind, wake?: AgentWake): ReactNode => (
    <WakeForm
      agent={agent}
      kind={kind}
      {...(wake === undefined ? {} : { wake })}
      onCancel={() => setForm(null)}
      onSave={async (next) => {
        await change(`wake:${next.id}`, (wakes) =>
          wakes.some(({ id }) => id === next.id)
            ? wakes.map((each) => (each.id === next.id ? next : each))
            : [...wakes, next],
        );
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
            if (form?.id === wake.id) return <li key={wake.id}>{formOf(wake.kind, wake)}</li>;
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
                    onClick={() => setForm({ kind: wake.kind, id: wake.id })}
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
      {form !== null && form.id === undefined && formOf(form.kind)}
      {form === null && agent.wakes.length < AGENT_WAKES_MAX && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="secondary" className="self-start max-sm:h-11 tablet:h-11" />}
          >
            <Plus />
            Add
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-auto">
            {kinds.map(({ kind, label }) => {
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

const TITLES: Readonly<Record<AgentWakeKind, string>> = {
  time: "At a set time",
  issue: "A new GitHub issue",
  program: "A program on this computer",
  chat: "Another chat",
};

/** What a job is told, by what gives it. */
const TEXT_LABELS: Readonly<Record<AgentWakeKind, string>> = {
  time: "What it does then",
  issue: "What it does with it (may stay empty)",
  program: "What it does with it (may stay empty)",
  chat: "What it is told first (may stay empty)",
};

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
  const phone = usePhone();
  const time = wake?.kind === "time" ? wake : null;
  const issue = wake?.kind === "issue" ? wake : null;
  const [days, setDays] = useState<readonly number[]>(time?.days ?? [1, 2, 3, 4, 5]);
  const [at, setAt] = useState(time?.at ?? "09:00");
  const [repo, setRepo] = useState(issue?.repo ?? "");
  const [by, setBy] = useState(issue?.by.join(", ") ?? "");
  const [label, setLabel] = useState(issue?.label ?? "");
  const [name, setName] = useState(wake?.kind === "program" ? wake.name : "");
  const [text, setText] = useState(wake?.text ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const program = agentIdOf(name, []);

  /** The wake as the form says it, or what is missing. */
  const said = (): AgentWake | string => {
    const own = {
      id: wake?.id ?? `w${Date.now().toString(36)}`,
      on: wake?.on ?? true,
      text: text.trim(),
    };
    switch (kind) {
      case "time": {
        if (days.length === 0) return "Pick at least one day.";
        if (own.text === "") return "Write what it does then.";
        return { ...own, kind, days: [...days], at, zone: time?.zone ?? zoneHere() };
      }
      case "issue": {
        const people = by.split(/[\s,]+/).flatMap((each) => {
          const plain = each.replace(/^@/, "");
          return plain === "" ? [] : [plain];
        });
        if (people.length === 0) return "Say whose issues count: anybody can open one.";
        const read = AgentWake.safeParse({
          ...own,
          kind,
          repo: repo.trim().replace(/^https?:\/\/github\.com\//, ""),
          by: people,
          label: label.trim() === "" ? null : label.trim(),
        });
        return read.success ? read.data : "Write the repository as owner/name.";
      }
      case "program": {
        if (name.trim() === "") return "Give the program a name.";
        const taken = agent.wakes.some(
          (each) => each.kind === "program" && each.name === program && each.id !== own.id,
        );
        return taken ? `${program} wakes it already.` : { ...own, kind, name: program };
      }
      case "chat":
        return { ...own, kind };
    }
  };
  const save = async (): Promise<void> => {
    const next = said();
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
      aria-label={TITLES[kind]}
      className="flex flex-col gap-3 rounded-lg border border-l2 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h4 className="text-[0.8125rem] font-medium text-t1">{TITLES[kind]}</h4>
      {kind === "time" && (
        <>
          <ToggleGroup
            multiple
            aria-label="Days"
            className="flex-wrap"
            value={days.map(String)}
            onValueChange={(next: string[]) => setDays(next.map(Number))}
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
              onChange={(nextHour, nextMinute) => setAt(`${two(nextHour)}:${two(nextMinute)}`)}
            />
            <p role="status" className="text-center text-xs text-t2">
              {clockWords(at)}
              {time !== null && time.zone !== zoneHere() ? `, ${time.zone}` : ""}
            </p>
          </div>
        </>
      )}
      {kind === "issue" && (
        <>
          <Field id={`${ids}-repo`} label="Repository">
            <Input
              id={`${ids}-repo`}
              value={repo}
              placeholder="owner/name"
              spellCheck={false}
              autoCapitalize="none"
              onChange={(event) => setRepo(event.target.value)}
            />
          </Field>
          <Field
            id={`${ids}-by`}
            label="Whose issues"
            hint="GitHub names. Anybody can open an issue in a public repository, so only these count."
          >
            <Input
              id={`${ids}-by`}
              value={by}
              spellCheck={false}
              autoCapitalize="none"
              onChange={(event) => setBy(event.target.value)}
            />
          </Field>
          <Field id={`${ids}-label`} label="Only with this label (may stay empty)">
            <Input
              id={`${ids}-label`}
              value={label}
              maxLength={50}
              onChange={(event) => setLabel(event.target.value)}
            />
          </Field>
        </>
      )}
      {kind === "program" && (
        <Field
          id={`${ids}-name`}
          label="The program's name"
          hint="A script on the server's computer wakes it with this command:"
        >
          <Input
            id={`${ids}-name`}
            value={name}
            maxLength={32}
            spellCheck={false}
            autoCapitalize="none"
            onChange={(event) => setName(event.target.value)}
          />
          <code className="block overflow-x-auto rounded-md bg-l1 px-2 py-1.5 font-mono text-xs whitespace-nowrap text-t2">
            omp-app agent wake {agent.id} --from {name.trim() === "" ? "<name>" : program} "what
            happened"
          </code>
        </Field>
      )}
      {kind === "chat" && (
        <p className="text-xs text-t3">
          A chat hands it a job by its name; the answers go back to that chat's thread.
        </p>
      )}
      <Field id={`${ids}-text`} label={TEXT_LABELS[kind]}>
        <Textarea
          id={`${ids}-text`}
          rows={3}
          maxLength={AGENT_WAKE_TEXT_MAX}
          value={text}
          onChange={(event) => setText(event.target.value)}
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
