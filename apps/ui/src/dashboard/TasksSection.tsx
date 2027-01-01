import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  type QueuedTask,
  type RunningChat,
  TASK_TEXT_MAX,
  TasksPort,
  type TaskTarget,
  type TaskWhen,
} from "@omp-app/contracts";
import { ArrowDown, ArrowUp, Pencil, Plus, Send, Trash2 } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { ChatTarget } from "../chat/controller";
import { fromLocalInput, inAnHour, localInput } from "../chat/taskTime";
import { WhenPicker } from "../chat/WhenPicker";
import { moment } from "../clock";
import { usePhone } from "../phone";
import { useTyped } from "../standing/typed";
import { addTask } from "./addTask";
import { problemWords } from "./problems";
import {
  TASKS_LATER as LATER,
  leftWords,
  savedText,
  targetChoices,
  targetWords,
  taskWords,
  useTasks,
  whenWords,
} from "./tasks";

/** A waiting task's message on its card: a notice's heading over its text. */
function TaskCardText({ text }: { readonly text: string }): ReactNode {
  const words = taskWords(text);
  return (
    <>
      {words.heading !== null && <p className="text-xs font-medium text-t2">{words.heading}</p>}
      <p className="line-clamp-2 text-[0.8125rem] whitespace-pre-wrap text-t1">{words.text}</p>
    </>
  );
}

/** A sent or failed task's message on one line: a notice's heading before its text. */
function TaskLineText({ text }: { readonly text: string }): ReactNode {
  const words = taskWords(text);
  return (
    <span className="truncate text-[0.8125rem] text-t1">
      {words.heading !== null && <span className="text-t3">{words.heading}: </span>}
      {words.text}
    </span>
  );
}

const labelled = (name: string | null): { label?: string } =>
  name === null ? {} : { label: name };

/** What a form's message is kept under until it is saved or cancelled (`useTyped`), as on the phone. */
const formOf = (task?: QueuedTask): string => `task:${task?.id ?? "new"}`;

/** The form of a new task (its chat picked here) or of a waiting one (its message and when it goes). */
function TaskForm({
  running,
  task,
  left,
  onSave,
  onCancel,
}: {
  readonly running: readonly RunningChat[];
  readonly task?: QueuedTask;
  /** Why the task does not wait any more: what is written here can only go as a new one. */
  readonly left?: string;
  readonly onSave: (args: {
    readonly text: string;
    readonly target: TaskTarget;
    readonly name: string | null;
    readonly when: TaskWhen;
  }) => Promise<void>;
  readonly onCancel: () => void;
}): ReactNode {
  const textId = useId();
  const phone = usePhone();
  const choices = targetChoices(running);
  // A notice is edited as its text, and chats named in a message by their names (`savedText`).
  const notice = task === undefined ? null : taskWords(task.text);
  const [typed, setTyped] = useTyped<string>(formOf(task));
  const text = typed ?? notice?.text ?? "";
  const [picked, setPicked] = useState("");
  // The first one to begin with, also where the form is open before the chats are read.
  const first = choices[0]?.value;
  if (picked === "" && first !== undefined) setPicked(first);
  const [when, setWhen] = useState<TaskWhen["kind"]>(task?.when.kind ?? "free");
  const [at, setAt] = useState(() =>
    localInput(task?.when.kind === "at" ? task.when.at : inAnHour(Date.now())),
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const choice = choices.find((each) => each.value === picked);
  const target = task?.target ?? choice?.target;
  const newChat = target?.kind === "new";

  const save = async (): Promise<void> => {
    if (text.trim() === "") {
      setProblem("Enter a message first.");
      return;
    }
    if (target === undefined) {
      setProblem(
        "Open a chat first. A task is sent to a running chat, or to a new chat in its folder.",
      );
      return;
    }
    let goes: TaskWhen;
    if (when === "at") {
      const ms = fromLocalInput(at);
      if (ms === null) {
        setProblem("Select a time.");
        return;
      }
      goes = { kind: "at", at: ms };
    } else {
      goes = { kind: newChat && when === "reset" ? "free" : when };
    }
    setSaving(true);
    setProblem(null);
    try {
      await onSave({
        text: savedText(text, task?.text),
        target,
        name: task?.label ?? choice?.name ?? null,
        when: goes,
      });
      setTyped(null);
    } catch (failure) {
      setProblem(problemWords(failure, LATER, "queue the task"));
      setSaving(false);
    }
  };

  return (
    <form
      aria-label={task === undefined ? "New task" : "Edit task"}
      className="flex flex-col gap-3 rounded-lg border border-l2 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="flex flex-col gap-1">
        <label htmlFor={textId} className="text-xs text-t3">
          {notice?.heading != null ? `Message · ${notice.heading}` : "Message"}
        </label>
        <Textarea
          id={textId}
          value={text}
          rows={3}
          maxLength={TASK_TEXT_MAX}
          onChange={(event) => setTyped(event.target.value)}
        />
      </div>
      {task === undefined && (
        <div className="flex min-h-11 flex-wrap items-center gap-2 text-[0.8125rem] text-t1">
          For
          {choices.length === 0 ? (
            <span className="text-t3">no running chat, open one first</span>
          ) : (
            <Select
              items={choices.map(({ value, label }) => ({ value, label }))}
              value={picked}
              onValueChange={(next) => {
                if (typeof next === "string") setPicked(next);
              }}
            >
              <SelectTrigger
                aria-label="Chat"
                size="sm"
                className="max-w-full min-w-48 justify-between dark:bg-transparent"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {choices.map((each) => (
                  <SelectItem key={each.value} value={each.value}>
                    {each.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      )}
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-xs text-t3">Send time</legend>
        <RadioGroup
          aria-label="Send time"
          className="gap-0"
          value={newChat && when === "reset" ? "free" : when}
          onValueChange={(next) => {
            if (next === "free" || next === "reset" || next === "at") setWhen(next);
          }}
        >
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the round mark inside is the control */}
          <label className="flex min-h-11 items-center gap-2 text-[0.8125rem] text-t1">
            <RadioGroupItem value="free" aria-label="As soon as the chat is idle" />
            As soon as the chat is idle
          </label>
          {!newChat && (
            // biome-ignore lint/a11y/noLabelWithoutControl: the round mark inside is the control
            <label className="flex min-h-11 items-center gap-2 text-[0.8125rem] text-t1">
              <RadioGroupItem
                value="reset"
                aria-label="After the provider's 5-hour window resets"
              />
              After the provider's 5-hour window resets
            </label>
          )}
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the round mark inside is the control */}
          <label className="flex min-h-11 items-center gap-2 text-[0.8125rem] text-t1">
            <RadioGroupItem value="at" aria-label="At a set time" />
            At a set time
          </label>
        </RadioGroup>
        {when === "at" && (
          <div className="w-72 max-w-full">
            <WhenPicker value={at} onChange={setAt} phone={phone} />
          </div>
        )}
        <p className="text-xs text-t3">
          A task is sent only when its chat is idle and not paused by you or by a usage rule. The
          tasks of a chat are sent one at a time, in the order of this list.
        </p>
      </fieldset>
      {left !== undefined && <p className="text-xs text-warn-ink">{left}</p>}
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving}>
          {left !== undefined
            ? "Queue as new task"
            : task === undefined
              ? "Queue message"
              : "Save task"}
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

/**
 * The tasks (#14): messages for chats, kept by the server and sent in this order as each chat is free, after its
 * provider's window resets, or at a time; each waiting one can move, go now, change or go; the done ones fold below.
 */
export function TasksSection({
  client,
  running,
  onOpenChat,
}: {
  readonly client: AppClient;
  readonly running: readonly RunningChat[];
  readonly onOpenChat?: (target: ChatTarget) => void;
}): ReactNode {
  const { tasks, problem, edit } = useTasks(client);
  // One half written when a phone's dashboard was closed is open again.
  const [begun] = useTyped<string>(formOf());
  const [adding, setAdding] = useState(begun !== null);
  /** The task whose form is open, as it was then. */
  const [editing, setEditing] = useState<QueuedTask | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const port = client.port(TasksPort);
  const act = (work: Promise<unknown>): void => {
    setFailure(null);
    work.catch((caught: unknown) => setFailure(problemWords(caught, LATER, "change the task")));
  };
  if (problem !== null && tasks === null)
    return <p className="text-[0.8125rem] text-t3">{problem}</p>;
  if (tasks === null) return <p className="text-[0.8125rem] text-t3">Loading…</p>;
  const waiting = tasks.filter((task) => task.state === "waiting");
  const done = tasks.filter((task) => task.state !== "waiting");
  // The form stays when its task goes out meanwhile: it went with what was written in it.
  const gone = editing !== null && !waiting.some(({ id }) => id === editing.id) ? editing : null;
  const rows = gone === null ? waiting : [...waiting, gone];

  return (
    <div className="flex flex-col gap-2">
      {rows.length === 0 && !adding && (
        <p className="text-[0.8125rem] text-t3">
          No tasks yet. A task is a message for a chat. It is sent when the chat is idle, after the
          usage window resets, or at a set time.
        </p>
      )}
      {rows.length > 0 && (
        <ol aria-label="Queued tasks" className="flex flex-col gap-2">
          {rows.map((task, index) =>
            editing?.id === task.id ? (
              <li key={task.id}>
                <TaskForm
                  running={running}
                  task={task}
                  {...(gone === null
                    ? {}
                    : {
                        left: leftWords(gone.id, done),
                      })}
                  onCancel={() => setEditing(null)}
                  onSave={async ({ text, target, name, when }) => {
                    if (gone === null) await port.update({ id: task.id, text, when });
                    else await addTask(client, { text, target, when, ...labelled(name) });
                    // Another one's form may be open by now, with what is being written in it.
                    setEditing((now) => (now?.id === task.id ? null : now));
                  }}
                />
              </li>
            ) : (
              <li
                key={task.id}
                className="flex flex-col gap-1 rounded-lg border border-l2 px-3 py-2"
              >
                <TaskCardText text={task.text} />
                <p className="text-xs text-t3">
                  {targetWords(task, running)} · {whenWords(task)}
                </p>
                <div className="flex flex-wrap items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Move up"
                    disabled={index === 0}
                    onClick={() => act(edit.move(task.id, waiting[index - 1]?.id ?? null))}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Move down"
                    disabled={index === waiting.length - 1}
                    onClick={() => act(edit.move(task.id, waiting[index + 2]?.id ?? null))}
                  >
                    <ArrowDown />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={task.when.kind === "free"}
                    onClick={() => act(edit.sendNow(task.id))}
                  >
                    <Send />
                    Send now
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Edit task"
                    onClick={() => setEditing(task)}
                  >
                    <Pencil />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Remove task"
                    onClick={() => act(edit.remove(task.id))}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </li>
            ),
          )}
        </ol>
      )}
      {adding ? (
        <TaskForm
          running={running}
          onCancel={() => setAdding(false)}
          onSave={async ({ text, target, name, when }) => {
            await addTask(client, { text, target, when, ...labelled(name) });
            setAdding(false);
          }}
        />
      ) : (
        <Button variant="secondary" className="self-start" onClick={() => setAdding(true)}>
          <Plus />
          New task
        </Button>
      )}
      {failure !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {failure}
        </p>
      )}
      {done.length > 0 && (
        <details className="group">
          <summary className="min-h-11 cursor-pointer content-center text-xs text-t3">
            Sent and failed ({done.length})
          </summary>
          <ol aria-label="Done tasks" className="flex flex-col">
            {done.map((task) => (
              <li
                key={task.id}
                className="flex flex-wrap items-center gap-2 border-b border-l2 py-1.5 last:border-b-0"
              >
                <div className="flex min-w-0 flex-1 flex-col">
                  <TaskLineText text={task.text} />
                  <span
                    className={`text-xs ${task.state === "failed" ? "text-bad-ink" : "text-t3"}`}
                  >
                    {task.state === "failed"
                      ? `Could not send. ${asSentence(task.problem ?? "The chat did not accept the task.")}`
                      : `Sent to ${targetWords(task, running)}${task.sentAt === null ? "" : ` · ${moment(task.sentAt)}`}`}
                  </span>
                </div>
                {task.state === "sent" && task.sentTo !== null && onOpenChat !== undefined && (
                  <Button
                    variant="ghost"
                    size="xs"
                    className="max-sm:h-11"
                    onClick={() => {
                      if (task.sentTo === null) return;
                      onOpenChat({
                        kind: "existing",
                        threadId: task.sentTo,
                        sessionFile: null,
                        ...(task.target.kind === "new" ? { folder: task.target.folder } : {}),
                      });
                    }}
                  >
                    Open chat
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Remove task"
                  onClick={() => act(edit.remove(task.id))}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}
