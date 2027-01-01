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
import {
  foldersOf,
  LIMITS,
  type Limit,
  limitOf,
  modelsToChoose,
  SITE_REFUSED,
  siteOf,
  withFolder,
  withTools,
} from "./forms";
import { TO_ALL } from "./toAll";
import { hasToAll } from "./useToAll";
import { Field } from "./Wakes";
import { otherTools, REPO, TOOL_GROUPS } from "./words";

type Change = (on: string, how: (agent: Agent) => Agent) => Promise<void>;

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
  const [choosing, setChoosing] = useState<"folder" | "repository" | null>(null);
  const [site, setSite] = useState("");
  const [siteProblem, setSiteProblem] = useState<string | null>(null);
  const siteId = useId();
  const setCan = (on: string, how: (now: Agent["can"]) => Agent["can"]): void =>
    void act(change(on, (now) => ({ ...now, can: how(now.can) })));
  const setRepo = (repo: string | null): Promise<void> =>
    change("repo", (now) => ({ ...now, can: { ...now.can, repo } }));
  const folders = foldersOf(can);
  const setFolder = (folder: string, as: "reads" | "writes" | null): void =>
    setCan(`folder:${folder}`, (now) => withFolder(now, folder, as));
  const addSite = (): void => {
    const name = siteOf(site);
    if (name === null) {
      setSiteProblem(SITE_REFUSED);
      return;
    }
    setSiteProblem(null);
    setSite("");
    if (!can.hosts.includes(name))
      setCan(`site:${name}`, (now) => ({ ...now, hosts: [...new Set([...now.hosts, name])] }));
  };
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="m-0 flex min-w-0 flex-col border-0 p-0">
        <legend className="mb-1 text-xs text-t2">Tools</legend>
        {TOOL_GROUPS.map((group) => (
          <Box
            key={group.label}
            label={group.label}
            hint={group.hint}
            on={group.tools.every((tool) => can.tools.includes(tool))}
            onSet={(on) => setCan(`tools:${group.label}`, (now) => withTools(now, group, on))}
          />
        ))}
        {hasToAll(client) && (
          <Box
            label={TO_ALL.may}
            hint={TO_ALL.mayHint}
            on={agent.sends === true}
            onSet={(sends) => void act(change("sends", (now) => ({ ...now, sends })))}
          />
        )}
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
      {can.repo !== undefined && (
        <fieldset aria-label="Repository" className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
          <legend className="mb-1 text-xs text-t2">{REPO.title}</legend>
          {can.repo === null ? (
            <p className="text-xs text-t3">None.</p>
          ) : (
            <>
              <Row label={can.repo} mono onRemove={() => void act(setRepo(null))} />
              <p className="text-xs text-t3">{REPO.about}</p>
            </>
          )}
          <Button
            variant="secondary"
            size="sm"
            className="self-start max-sm:h-11 tablet:h-11"
            onClick={() => setChoosing("repository")}
          >
            {can.repo === null ? REPO.add : REPO.other}
          </Button>
        </fieldset>
      )}
      <fieldset aria-label="Folders" className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
        <legend className="mb-1 text-xs text-t2">Additional folders</legend>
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
                aria-label={`Permissions for ${folder}`}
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
            Programs that run later in a folder the agent may change can run files that the agent
            left there.
          </p>
        )}
        <Button
          variant="secondary"
          size="sm"
          className="self-start max-sm:h-11 tablet:h-11"
          onClick={() => setChoosing("folder")}
        >
          Add folder
        </Button>
      </fieldset>
      <fieldset aria-label="Sites" className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
        <legend className="mb-1 text-xs text-t2">Sites its programs and pages can access</legend>
        {can.hosts.length === 0 && <p className="text-xs text-t3">None.</p>}
        {can.hosts.map((host) => (
          <Row
            key={host}
            label={host === "*" ? "All sites" : host}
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
      <Dialog open={choosing !== null} onOpenChange={() => setChoosing(null)}>
        {choosing === "repository" && (
          <OpenFolder
            client={client}
            start={keptLaunchFolder() ?? FolderPath.parse("/")}
            home={null}
            title={REPO.title}
            about={REPO.about}
            action="Select"
            onOpen={(folder) => setRepo(folder).then(() => setChoosing(null))}
            onClose={() => setChoosing(null)}
          />
        )}
        {choosing === "folder" && (
          <OpenFolder
            client={client}
            start={keptLaunchFolder() ?? FolderPath.parse("/")}
            home={null}
            title="Allow a folder"
            about={`${agent.name} can read the files in this folder. You can allow changes afterwards.`}
            action="Allow"
            onOpen={(folder) => {
              setChoosing(null);
              if (!can.reads.includes(folder) && !can.writes.includes(folder))
                setFolder(folder, "reads");
            }}
            onClose={() => setChoosing(null)}
          />
        )}
      </Dialog>
    </div>
  );
}

/** A thing it may do or not, with a word on what that lets it. */
function Box({
  label,
  hint,
  on,
  onSet,
}: {
  readonly label: string;
  readonly hint: string;
  readonly on: boolean;
  readonly onSet: (on: boolean) => void;
}): ReactNode {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the box inside is the control
    <label className="flex min-h-9 items-center gap-2.5 py-1 text-[0.8125rem] text-t1 max-sm:min-h-11 tablet:min-h-11">
      <Checkbox checked={on} aria-label={label} onCheckedChange={(next) => onSet(next === true)} />
      <span className="flex min-w-0 flex-col leading-tight">
        {label}
        <span className="text-xs text-t3">{hint}</span>
      </span>
    </label>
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
      {/* A path says the most at its end, and a touch screen shows no title: it takes a second line. */}
      <span
        className={`min-w-0 flex-1 text-t1 ${mono ? "font-mono text-xs break-all" : "truncate text-[0.8125rem]"}`}
        title={label}
      >
        {label}
      </span>
      {children}
      <Button
        variant="ghost"
        size="icon-sm"
        className="text-t3 hover:text-t1 max-sm:size-11 tablet:size-11"
        aria-label={`Remove ${label}`}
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
  const items = modelsToChoose(models, agent.model).map(({ value, label }) => ({
    value: value ?? ANY,
    label,
  }));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <span className="text-xs text-t2">Model</span>
        <Select
          items={items}
          value={agent.model ?? ANY}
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
      {(["jobsADay", "dollarsAWeek"] as const).map((limit) => (
        <Field
          key={limit}
          id={`${ids}-${limit}`}
          label={LIMITS[limit].label}
          hint={LIMITS[limit].hint}
        >
          <NumberInput
            id={`${ids}-${limit}`}
            limit={limit}
            value={agent[limit]}
            onSet={(how) => void act(change(limit, how))}
          />
        </Field>
      ))}
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
    </div>
  );
}

/** A number, taken when the field is left or Enter is pressed. */
function NumberInput({
  id,
  limit,
  value,
  onSet,
}: {
  readonly id: string;
  readonly limit: Limit;
  readonly value: number | null;
  readonly onSet: (how: (agent: Agent) => Agent) => void;
}): ReactNode {
  /** What is typed and not taken yet. */
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const take = (): void => {
    if (typed === null) return;
    const how = limitOf(limit, typed);
    if (typeof how === "string") {
      setProblem(how);
      return;
    }
    if (typed.trim() !== String(value ?? "")) onSet(how);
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
