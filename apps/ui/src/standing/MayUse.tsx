import type { AppClient } from "@omp-app/client";
import { type Agent, AppPort, FolderPath, type UsableModel } from "@omp-app/contracts";
import { X } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { keptLaunchFolder } from "../folders/folder";
import { OpenFolder } from "../folders/OpenFolder";
import { Field } from "./Wakes";
import { otherTools, TOOL_GROUPS } from "./words";

type Change = (on: string, how: (agent: Agent) => Agent) => Promise<void>;

/** A site's name, `*.name` for all under it, or `*` for every one. */
const SITE = /^(?:\*|(?:\*\.)?(?:[a-z0-9-]+\.)*[a-z0-9-]+(?::\d+)?)$/;

function useSaid(): readonly [string | null, (work: Promise<unknown>) => Promise<void>] {
  const [problem, setProblem] = useState<string | null>(null);
  const act = async (work: Promise<unknown>): Promise<void> => {
    setProblem(null);
    try {
      await work;
    } catch (failure) {
      setProblem(failure instanceof Error ? failure.message : String(failure));
    }
  };
  return [problem, act];
}

/** What an agent's chats may use beside their own folder: tools, folders, sites. What is not here is not there for them. */
export function MayUse({
  client,
  agent,
  change,
}: {
  readonly client: AppClient;
  readonly agent: Agent;
  readonly change: Change;
}): ReactNode {
  const { can } = agent;
  const [problem, act] = useSaid();
  const [choosing, setChoosing] = useState(false);
  const [site, setSite] = useState("");
  const [siteProblem, setSiteProblem] = useState<string | null>(null);
  const siteId = useId();
  const setCan = (on: string, how: (now: Agent["can"]) => Agent["can"]): void =>
    void act(change(on, (now) => ({ ...now, can: how(now.can) })));
  const folders = [
    ...can.reads.map((folder) => ({ folder, changes: false })),
    ...can.writes.map((folder) => ({ folder, changes: true })),
  ].sort((a, b) => a.folder.localeCompare(b.folder));
  const setFolder = (folder: string, as: "reads" | "writes" | null): void =>
    setCan(`folder:${folder}`, (now) => {
      const reads = now.reads.filter((each) => each !== folder);
      const writes = now.writes.filter((each) => each !== folder);
      return {
        ...now,
        reads: as === "reads" ? [...reads, folder] : reads,
        writes: as === "writes" ? [...writes, folder] : writes,
      };
    });
  const addSite = (): void => {
    const name = site
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/.*$/, "");
    if (!SITE.test(name)) {
      setSiteProblem("Write a site as example.com.");
      return;
    }
    setSiteProblem(null);
    setSite("");
    if (!can.hosts.includes(name))
      setCan(`site:${name}`, (now) => ({ ...now, hosts: [...new Set([...now.hosts, name])] }));
  };
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="m-0 flex flex-col border-0 p-0">
        <legend className="mb-1 text-xs text-t2">Tools</legend>
        {TOOL_GROUPS.map((group) => {
          const on = group.tools.every((tool) => can.tools.includes(tool));
          return (
            // biome-ignore lint/a11y/noLabelWithoutControl: the box inside is the control
            <label
              key={group.label}
              className="flex min-h-9 items-center gap-2.5 py-1 text-[0.8125rem] text-t1 max-sm:min-h-11 tablet:min-h-11"
            >
              <Checkbox
                checked={on}
                aria-label={group.label}
                onCheckedChange={(next) =>
                  setCan(`tools:${group.label}`, (now) => {
                    const rest = now.tools.filter((tool) => !group.tools.includes(tool));
                    return { ...now, tools: next === true ? [...rest, ...group.tools] : rest };
                  })
                }
              />
              <span className="flex min-w-0 flex-col leading-tight">
                {group.label}
                <span className="text-xs text-t3">{group.hint}</span>
              </span>
            </label>
          );
        })}
        {otherTools(can.tools).map((tool) => (
          <Row
            key={tool}
            label={tool}
            onRemove={() =>
              setCan(`tool:${tool}`, (now) => ({
                ...now,
                tools: now.tools.filter((each) => each !== tool),
              }))
            }
          />
        ))}
      </fieldset>
      <fieldset aria-label="Folders" className="m-0 flex flex-col gap-1 border-0 p-0">
        <legend className="mb-1 text-xs text-t2">Folders beside its own</legend>
        {folders.length === 0 && <p className="text-xs text-t3">None.</p>}
        {folders.map(({ folder, changes }) => (
          <Row key={folder} label={folder} mono onRemove={() => setFolder(folder, null)}>
            <Select
              items={[
                { value: "reads", label: "May read" },
                { value: "writes", label: "May change" },
              ]}
              value={changes ? "writes" : "reads"}
              onValueChange={(next) => {
                if (next === "reads" || next === "writes") setFolder(folder, next);
              }}
            >
              <SelectTrigger
                size="sm"
                aria-label={`What it may do in ${folder}`}
                className="dark:bg-transparent"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="reads">May read</SelectItem>
                <SelectItem value="writes">May change</SelectItem>
              </SelectContent>
            </Select>
          </Row>
        ))}
        {folders.some(({ changes }) => changes) && (
          <p className="text-xs text-t3">
            Whatever runs in a folder it may change later runs what it left there.
          </p>
        )}
        <Button
          variant="secondary"
          size="sm"
          className="self-start max-sm:h-11 tablet:h-11"
          onClick={() => setChoosing(true)}
        >
          Add a folder
        </Button>
      </fieldset>
      <fieldset aria-label="Sites" className="m-0 flex flex-col gap-1 border-0 p-0">
        <legend className="mb-1 text-xs text-t2">Sites its programs and pages may reach</legend>
        {can.hosts.length === 0 && <p className="text-xs text-t3">None.</p>}
        {can.hosts.map((host) => (
          <Row
            key={host}
            label={host === "*" ? "Every site" : host}
            mono={host !== "*"}
            onRemove={() =>
              setCan(`site:${host}`, (now) => ({
                ...now,
                hosts: now.hosts.filter((each) => each !== host),
              }))
            }
          />
        ))}
        <form
          className="flex max-w-sm gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            addSite();
          }}
        >
          <Input
            id={siteId}
            aria-label="A site to add"
            placeholder="example.com, or * for every site"
            spellCheck={false}
            autoCapitalize="none"
            value={site}
            onChange={(event) => setSite(event.target.value)}
          />
          <Button type="submit" variant="secondary" disabled={site.trim() === ""}>
            Add
          </Button>
        </form>
        {siteProblem !== null && (
          <p role="alert" className="text-xs text-bad-ink">
            {siteProblem}
          </p>
        )}
      </fieldset>
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
      <Dialog open={choosing} onOpenChange={setChoosing}>
        {choosing && (
          <OpenFolder
            client={client}
            start={keptLaunchFolder() ?? FolderPath.parse("/")}
            home={null}
            title="A folder it may use"
            about={`${agent.name} may read what is in it. Say afterwards whether it may change it too.`}
            action="Allow"
            onOpen={(folder) => {
              setChoosing(false);
              if (!can.reads.includes(folder) && !can.writes.includes(folder))
                setFolder(folder, "reads");
            }}
            onClose={() => setChoosing(false)}
          />
        )}
      </Dialog>
    </div>
  );
}

/** One thing it may use, with what takes it away again. */
function Row({
  label,
  mono = false,
  children,
  onRemove,
}: {
  readonly label: string;
  readonly mono?: boolean;
  readonly children?: ReactNode;
  readonly onRemove: () => void;
}): ReactNode {
  return (
    <div className="flex min-h-8 items-center gap-1">
      <span
        className={`min-w-0 flex-1 truncate text-[0.8125rem] text-t1 ${mono ? "font-mono text-xs" : ""}`}
        title={label}
      >
        {label}
      </span>
      {children}
      <Button
        variant="ghost"
        size="icon-sm"
        className="text-t3 hover:text-t1 max-sm:size-11 tablet:size-11"
        aria-label={`Take away ${label}`}
        onClick={onRemove}
      >
        <X />
      </Button>
    </div>
  );
}

const ANY = "";

/** An agent's model, and how much it may do: jobs a day, dollars in seven days. */
export function Limits({
  client,
  agent,
  change,
}: {
  readonly client: AppClient;
  readonly agent: Agent;
  readonly change: Change;
}): ReactNode {
  const ids = useId();
  const [problem, act] = useSaid();
  const [models, setModels] = useState<readonly UsableModel[]>([]);
  useEffect(() => {
    let active = true;
    client
      .port(AppPort)
      .usableModels({})
      .then(
        (read) => {
          if (active) setModels(read.models);
        },
        () => undefined,
      );
    return () => {
      active = false;
    };
  }, [client]);
  const listed = models.map((model) => ({
    value: `${model.provider}/${model.modelId}`,
    label: `${model.name === "" ? model.modelId : model.name} · ${model.provider}`,
  }));
  const chosen = agent.model ?? ANY;
  const items = [
    { value: ANY, label: "As a new chat takes it" },
    // Its own stands there while the list is on its way, or when it is no more among them.
    ...(chosen === ANY || listed.some(({ value }) => value === chosen)
      ? []
      : [{ value: chosen, label: chosen }]),
    ...listed,
  ];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <span className="text-xs text-t2">Model</span>
        <Select
          items={items}
          value={chosen}
          onValueChange={(next) => {
            if (typeof next === "string")
              void act(change("model", (now) => ({ ...now, model: next === ANY ? null : next })));
          }}
        >
          <SelectTrigger aria-label="Model" className="w-full max-w-sm dark:bg-transparent">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {items.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Field
        id={`${ids}-jobs`}
        label="Jobs a day, at most"
        hint="Further ones wait until the next day."
      >
        <NumberInput
          id={`${ids}-jobs`}
          value={agent.jobsADay}
          min={1}
          max={200}
          onSet={(next) =>
            next === null
              ? "Write a number from 1 to 200."
              : act(change("jobsADay", (now) => ({ ...now, jobsADay: Math.round(next) })))
          }
        />
      </Field>
      <Field
        id={`${ids}-dollars`}
        label="Dollars in seven days, at most"
        hint="By the models' prices. Past it no job begins, and one at work gets no answer. Empty: no end."
      >
        <NumberInput
          id={`${ids}-dollars`}
          value={agent.dollarsAWeek}
          min={0.01}
          max={100_000}
          onSet={(next) => act(change("dollarsAWeek", (now) => ({ ...now, dollarsAWeek: next })))}
        />
      </Field>
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
    </div>
  );
}

/** A number, taken when the field is left or Enter is pressed; `onSet` gives back why one is not taken. */
function NumberInput({
  id,
  value,
  min,
  max,
  onSet,
}: {
  readonly id: string;
  readonly value: number | null;
  readonly min: number;
  readonly max: number;
  readonly onSet: (next: number | null) => Promise<void> | string;
}): ReactNode {
  /** What is typed and not taken yet. */
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const take = (): void => {
    if (typed === null) return;
    const said = typed.trim();
    const next = said === "" ? null : Number(said);
    if (next !== null && !(next >= min && next <= max)) {
      setProblem(`Write a number from ${min} to ${max}.`);
      return;
    }
    if (next !== value) {
      const refused = onSet(next);
      if (typeof refused === "string") {
        setProblem(refused);
        return;
      }
    }
    setProblem(null);
    setTyped(null);
  };
  return (
    <>
      <Input
        id={id}
        inputMode="decimal"
        className="max-w-32"
        aria-invalid={problem !== null}
        value={typed ?? (value === null ? "" : String(value))}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={take}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          take();
        }}
      />
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
    </>
  );
}
