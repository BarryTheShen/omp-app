import type { AppClient } from "@omp-app/client";
import {
  AGENT_ABOUT_MAX,
  AGENT_BRIEF_MAX,
  AGENT_NAME_MAX,
  type AgentId,
  type AgentJob,
  type AgentPage as AgentPageRead,
} from "@omp-app/contracts";
import { cn } from "cn";
import { Check, ChevronLeft, CircleStop, Ellipsis, Pencil, Trash2, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Section } from "../dashboard/Section";
import { useLate } from "../late";
import { uploadsOf } from "../panels/workbench/pictures";
import { useMinute } from "../panels/workbench/threads";
import { WorkbenchBox } from "../panels/workbench/WorkbenchBox";
import { Markdown } from "../vendor/collab-web/components/transcript/Markdown";
import { fmtCost } from "../vendor/collab-web/lib/format";
import { Mark } from "./AgentRows";
import { deleteWords } from "./forms";
import { Limits, MayUse } from "./MayUse";
import { useTyped } from "./typed";
import { type AgentPageState, useAgentPage } from "./useAgents";
import { Field, Wakes } from "./Wakes";
import { isOpen, jobOf, jobsInOrder, noteWords, rowLine, stateWords, whyWords } from "./words";

/** The jobs its page shows before "All of them". */
const JOBS_SHOWN = 8;

const messageOf = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/**
 * An agent's page, in a chat's place: a box that gives it a job, its jobs, what wakes it, what it does, the notes its
 * jobs leave each other, and what it may use. Every part changes where it stands; nothing here needs another page.
 */
export function AgentPageBody({
  client,
  id,
  back,
  onName,
  onThread,
  onGone,
}: {
  readonly client: AppClient;
  readonly id: AgentId;
  /** A phone's ‹ Chats. */
  readonly back?: ReactNode;
  /** Its name, for what the page stands in. */
  readonly onName?: (name: string) => void;
  /** Shows a job's thread, in its chat. */
  readonly onThread: (thread: string, chat: string | null) => void;
  /** The agent was deleted here: the page has nothing more to show. */
  readonly onGone: () => void;
}): ReactNode {
  const state = useAgentPage(client, id);
  const { page, problem, gone } = state;
  const [leaving, setLeaving] = useState(false);
  const late = useLate();
  const name = page?.agent.name;
  // biome-ignore lint/correctness/useExhaustiveDependencies: said when the name is another, not when who hears it is
  useEffect(() => {
    if (name !== undefined) onName?.(name);
  }, [name]);
  if (page === null || (gone && !leaving))
    return (
      <div className="flex h-full min-h-0 flex-col bg-l0">
        {back !== undefined && (
          <header className="flex min-h-11 shrink-0 items-center border-b border-l2 px-2 py-1">
            {back}
          </header>
        )}
        <p className="grid flex-1 place-items-center px-6 text-center text-[0.8125rem] text-t3">
          {gone
            ? "This agent is no longer available."
            : (problem ?? (late ? "Loading the agent…" : null))}
        </p>
      </div>
    );
  const { agent } = page;
  return (
    <div data-tour="agent-page" className="flex h-full min-h-0 flex-col bg-l0">
      <Head
        page={page}
        state={state}
        back={back}
        leaving={leaving}
        onLeaving={setLeaving}
        onGone={onGone}
      />
      <div
        className={cn(
          "@container min-h-0 flex-1 overflow-y-auto overscroll-contain",
          leaving && "invisible",
        )}
      >
        <div className="mx-auto grid w-full max-w-[1400px] gap-4 p-3 sm:p-4 @4xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] @4xl:items-start">
          <div className="flex min-w-0 flex-col gap-4">
            <GiveJob client={client} state={state} name={agent.name} />
            <Card>
              <Section title="Jobs">
                <Jobs page={page} state={state} onThread={onThread} />
              </Section>
            </Card>
            <Card>
              <Section title="Instructions" hint="Every job starts with this.">
                <Brief id={agent.id} text={agent.brief} state={state} />
              </Section>
              <Section
                title="Notes"
                hint="Notes that the agent's jobs leave for later jobs, up to one page."
              >
                <Notes page={page} onThread={onThread} />
              </Section>
            </Card>
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <Card>
              <Section title="Triggers" hint="Each trigger starts a separate job.">
                <Wakes
                  agent={agent}
                  problems={page.problems}
                  change={(on, how) =>
                    state.change(on, (now) => ({ ...now, wakes: how(now.wakes) }))
                  }
                />
              </Section>
            </Card>
            <Card>
              <Section
                title="Permissions"
                hint="The agent has its own folder. It cannot use anything else on the computer unless you allow it here."
              >
                {page.open !== null && (
                  <p className="rounded-lg border border-l2 px-3 py-2 text-xs text-warn-ink">
                    On this computer, its jobs can access everything that your own chats can.{" "}
                    {page.open}
                  </p>
                )}
                <MayUse client={client} agent={agent} change={state.change} />
              </Section>
              <Section title="Limits" hint={`Last seven days: ${fmtCost(page.week)}`}>
                <Limits client={client} agent={agent} change={state.change} />
              </Section>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

const Card = ({ children }: { readonly children: ReactNode }): ReactNode => (
  <div className="overflow-hidden rounded-lg border border-l2 bg-panel">{children}</div>
);

/** The page's top: its name and what it is for, whether anything wakes it, and a menu to rename or delete it. */
function Head({
  page,
  state,
  back,
  leaving,
  onLeaving,
  onGone,
}: {
  readonly page: AgentPageRead;
  readonly state: AgentPageState;
  readonly back?: ReactNode;
  /** Its deletion was pressed, and the server has not answered. */
  readonly leaving: boolean;
  readonly onLeaving: (leaving: boolean) => void;
  readonly onGone: () => void;
}): ReactNode {
  const { agent } = page;
  const now = useMinute();
  const ids = useId();
  const deleting = deleteWords(agent.name);
  const [naming, setNaming] = useTyped<{ readonly name: string; readonly about: string }>(
    `name:${agent.id}`,
  );
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const act = async (work: () => Promise<unknown>): Promise<boolean> => {
    setProblem(null);
    try {
      await work();
      return true;
    } catch (failure) {
      setProblem(messageOf(failure));
      return false;
    }
  };
  const saveName = async (): Promise<void> => {
    if (naming === null) return;
    const name = naming.name.trim();
    if (name === "") {
      setProblem("Enter a name.");
      return;
    }
    const about = naming.about.trim();
    setNaming(null);
    // Refused (another has the name): what was typed comes back with the reason.
    if (!(await act(() => state.change("name", (as) => ({ ...as, name, about })))))
      setNaming({ name, about });
  };
  return (
    <header className="shrink-0 border-b border-l2">
      <div className="flex min-h-11 items-center gap-2 px-2 py-1">
        {back}
        <div className="flex min-w-0 flex-1 flex-col px-2 py-1 leading-tight">
          <h2 className="truncate text-base font-medium text-t1">{agent.name}</h2>
          <p className="truncate text-xs text-t3">
            {leaving
              ? "Deleting…"
              : [agent.about, rowLine({ on: agent.on, jobs: page.jobs, next: page.next }, now)]
                  .filter((part) => part !== "")
                  .join(" · ")}
          </p>
        </div>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the switch inside is the control */}
        <label className="flex h-11 items-center gap-2 text-xs text-t2">
          {agent.on ? "On" : "Off"}
          <Switch
            aria-label="Allow triggers"
            checked={agent.on}
            onCheckedChange={(on) => act(() => state.change("on", (as) => ({ ...as, on })))}
          />
        </label>
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label="More"
            render={<Button variant="ghost" size="icon" className="text-t2 max-sm:size-11" />}
          >
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-auto">
            <DropdownMenuItem onClick={() => setNaming({ name: agent.name, about: agent.about })}>
              <Pencil />
              Name and purpose
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => setAsking(true)}>
              <Trash2 />
              Delete…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {naming !== null && (
        <form
          aria-label="Name and purpose"
          className="flex max-w-xl flex-col gap-3 px-4 pb-4"
          onSubmit={(event) => {
            event.preventDefault();
            void saveName();
          }}
        >
          <Field id={`${ids}-name`} label="Name">
            <Input
              id={`${ids}-name`}
              autoFocus
              maxLength={AGENT_NAME_MAX}
              value={naming.name}
              onChange={(event) => setNaming({ ...naming, name: event.target.value })}
            />
          </Field>
          <Field id={`${ids}-about`} label="Purpose in one line (optional)">
            <Input
              id={`${ids}-about`}
              maxLength={AGENT_ABOUT_MAX}
              value={naming.about}
              onChange={(event) => setNaming({ ...naming, about: event.target.value })}
            />
          </Field>
          <div className="flex gap-2">
            <Button type="submit">Save</Button>
            <Button type="button" variant="ghost" onClick={() => setNaming(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {problem !== null && (
        <p role="alert" className="px-4 pb-2 text-xs text-bad-ink">
          {problem}
        </p>
      )}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{deleting.title}</AlertDialogTitle>
            <AlertDialogDescription>{deleting.text}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setAsking(false);
                onLeaving(true);
                void act(() => state.remove()).then((done) => {
                  if (done) onGone();
                  else onLeaving(false);
                });
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </header>
  );
}

/** The box that gives it a job: a message, with pictures; each opens a thread. */
function GiveJob({
  client,
  state,
  name,
}: {
  readonly client: AppClient;
  readonly state: AgentPageState;
  readonly name: string;
}): ReactNode {
  const id = state.page?.agent.id;
  if (id === undefined) return null;
  return (
    <section aria-label="Assign a job">
      <WorkbenchBox
        client={client}
        kept={`new:agent:${id}`}
        to={null}
        place={{ kind: "agent", id }}
        label={`Assign a job to ${name}`}
        placeholder="Assign a job…"
        sendLabel="Assign job"
        hint={(sending) => (sending === 0 ? "Creates a thread" : "Sending…")}
        menuOf={null}
        sent={null}
        onSend={(out) => state.give(crypto.randomUUID(), out.message, uploadsOf(out.pictures))}
      />
    </section>
  );
}

/** Its jobs: the open ones first, then the last ones done, each with its thread, its state, who gave it and its cost. */
function Jobs({
  page,
  state,
  onThread,
}: {
  readonly page: AgentPageRead;
  readonly state: AgentPageState;
  readonly onThread: (thread: string, chat: string | null) => void;
}): ReactNode {
  const now = useMinute();
  const [all, setAll] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const jobs = jobsInOrder(page.jobs);
  const shown = all ? jobs : jobs.slice(0, JOBS_SHOWN);
  const nothing = jobs.length === 0 && state.onItsWay.length === 0;
  const stop = (job: string): void => {
    setProblem(null);
    state.stopJob(job).catch((failure: unknown) => setProblem(messageOf(failure)));
  };
  return (
    <div className="flex flex-col gap-2">
      {nothing ? (
        <p className="text-[0.8125rem] text-t3">No jobs yet.</p>
      ) : (
        <ul aria-label="Jobs" className="-mx-2 flex flex-col">
          {state.onItsWay.map((job) => (
            <li key={job.call} className="flex min-h-11 items-center gap-2.5 px-2 py-1.5 text-t2">
              <Mark mark="waiting" />
              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                <span className="truncate text-[0.8125rem]">{job.title}</span>
                <span className="text-xs text-t3">Sending</span>
              </span>
            </li>
          ))}
          {shown.map((job) => (
            <JobRow
              key={job.id}
              job={job}
              now={now}
              stopping={state.stopping.has(job.id)}
              onThread={onThread}
              onStop={() => stop(job.id)}
            />
          ))}
        </ul>
      )}
      {jobs.length > shown.length && (
        <Button
          variant="ghost"
          size="sm"
          className="self-start text-t2 max-sm:h-11 tablet:h-11"
          onClick={() => setAll(true)}
        >
          All {jobs.length}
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

/** What its jobs left for the next one: a line each, and under it when and by which job, whose thread a click opens. */
function Notes({
  page: { notes, jobs },
  onThread,
}: {
  readonly page: AgentPageRead;
  readonly onThread: (thread: string, chat: string | null) => void;
}): ReactNode {
  const now = useMinute();
  if (notes.length === 0) return <p className="text-[0.8125rem] text-t3">No notes yet.</p>;
  return (
    <ul aria-label="Notes" className="flex flex-col gap-3">
      {notes.map((note) => {
        const { thread } = note;
        const job = jobOf(note, jobs);
        const words = noteWords(note, job, now);
        return (
          <li key={note.id} className="flex min-w-0 flex-col items-start">
            <div className="w-full text-sm break-words text-t1">
              <Markdown text={note.text} />
            </div>
            {thread === null ? (
              <span className="text-xs text-t3">{words}</span>
            ) : (
              <button
                type="button"
                className="max-w-full truncate rounded-sm text-left text-xs text-t3 outline-none hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11 tablet:min-h-11"
                onClick={() => onThread(thread, job?.chat ?? null)}
              >
                {words}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function JobRow({
  job,
  now,
  stopping,
  onThread,
  onStop,
}: {
  readonly job: AgentJob;
  readonly now: number;
  readonly stopping: boolean;
  readonly onThread: (thread: string, chat: string | null) => void;
  readonly onStop: () => void;
}): ReactNode {
  const { thread } = job;
  const open = isOpen(job) && !stopping;
  const words = stopping ? "Stopping" : stateWords(job, now);
  const said = (
    <>
      <JobMark job={job} />
      <span className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className="truncate text-[0.8125rem] text-t1">{job.title}</span>
        <span
          className={cn(
            "truncate text-xs",
            job.state === "asks" && open
              ? "text-warn-ink"
              : job.state === "failed"
                ? "text-bad-ink"
                : "text-t3",
          )}
        >
          {words} · {whyWords(job)}
        </span>
      </span>
      {job.spent > 0 && (
        <span className="shrink-0 text-xs text-t3 tabular-nums">{fmtCost(job.spent)}</span>
      )}
    </>
  );
  const line = "flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-1.5";
  return (
    <li className="flex items-center rounded-md hover:bg-l1">
      {thread === null ? (
        <div className={line}>{said}</div>
      ) : (
        <button
          type="button"
          className={cn(
            line,
            "text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          )}
          onClick={() => onThread(thread, job.chat)}
        >
          {said}
        </button>
      )}
      {open && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="mr-1 shrink-0 text-t3 hover:text-t1 max-sm:size-11 tablet:size-11"
          aria-label={`Stop ${job.title}`}
          onClick={onStop}
        >
          <CircleStop />
        </Button>
      )}
    </li>
  );
}

function JobMark({ job }: { readonly job: AgentJob }): ReactNode {
  const small = "-mx-[3px] size-3 shrink-0";
  switch (job.state) {
    case "done":
      return <Check aria-hidden="true" className={cn(small, "text-t3")} />;
    case "failed":
      return <X aria-hidden="true" className={cn(small, "text-bad-ink")} />;
    case "stopped":
      return <CircleStop aria-hidden="true" className={cn(small, "text-t3")} />;
    default:
      return <Mark mark={job.state} />;
  }
}

/** The job description, changed where it stands. */
function Brief({
  id,
  text,
  state,
}: {
  readonly id: AgentId;
  readonly text: string;
  readonly state: AgentPageState;
}): ReactNode {
  /** What is typed; null: it is not being changed. */
  const [typed, setTyped] = useTyped<string>(`brief:${id}`);
  const [problem, setProblem] = useState<string | null>(null);
  if (typed === null)
    return (
      <div className="flex flex-col items-start gap-2">
        {text.trim() === "" ? (
          <p className="text-[0.8125rem] text-warn-ink">
            No instructions yet. Describe what the agent does and what it must not do.
          </p>
        ) : (
          <div className="w-full text-sm break-words text-t1">
            <Markdown text={text} />
          </div>
        )}
        <Button
          variant="secondary"
          size="sm"
          className="max-sm:h-11 tablet:h-11"
          onClick={() => setTyped(text)}
        >
          <Pencil />
          Edit
        </Button>
      </div>
    );
  const save = async (): Promise<void> => {
    setProblem(null);
    setTyped(null);
    try {
      await state.change("brief", (as) => ({ ...as, brief: typed.trim() }));
    } catch (failure) {
      // What was typed comes back with the reason.
      setTyped(typed);
      setProblem(messageOf(failure));
    }
  };
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Textarea
        aria-label="Instructions"
        autoFocus
        rows={Math.min(20, Math.max(6, typed.split("\n").length + 1))}
        maxLength={AGENT_BRIEF_MAX}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
      />
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit">Save</Button>
        <Button type="button" variant="ghost" onClick={() => setTyped(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** An agent's page on a phone: it fills the screen. */
export function AgentPage({
  client,
  id,
  onClose,
  onThread,
}: {
  readonly client: AppClient;
  readonly id: AgentId | null;
  readonly onClose: () => void;
  readonly onThread: (thread: string, chat: string | null) => void;
}): ReactNode {
  return (
    <Dialog
      open={id !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {id !== null && (
        <DialogContent
          showCloseButton={false}
          className="fixed inset-0 flex h-full max-h-none w-full max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 pt-(--safe-top) pr-(--safe-right) pb-(--safe-bottom) pl-(--safe-left) ring-0 sm:max-w-none"
        >
          <DialogTitle className="sr-only">Agent</DialogTitle>
          <AgentPageBody
            client={client}
            id={id}
            back={
              <Button variant="ghost" className="h-11 shrink-0 text-t2" onClick={onClose}>
                <ChevronLeft />
                Chats
              </Button>
            }
            onThread={(thread, chat) => {
              onClose();
              onThread(thread, chat);
            }}
            onGone={onClose}
          />
        </DialogContent>
      )}
    </Dialog>
  );
}
