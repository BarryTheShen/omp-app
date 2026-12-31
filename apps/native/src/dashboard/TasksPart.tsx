/**
 * The dashboard's Tasks (#14, `apps/ui/src/dashboard/TasksSection.tsx`): messages for chats, or a new chat in a folder,
 * that the server sends in this order as each chat is free, after its provider's 5-hour window resets, or at a time.
 * Each waiting one moves up or down, goes now, changes or goes away; New task adds one; the sent and failed ones fold
 * below with Open chat.
 */

import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  type QueuedTask,
  type RunningChat,
  TASK_TEXT_MAX,
  TasksPort,
  type TaskTarget,
  type TaskWhen,
  type ThreadId,
  withAppNotice,
} from "@omp-app/contracts";
import { useState } from "react";
import { Alert, Keyboard, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import {
  fromLocalInput,
  inAnHour,
  localInput,
  quickTimes,
  timeWords,
} from "../../../ui/src/chat/taskTime";
import { addTask } from "../../../ui/src/dashboard/addTask";
import { problemWords } from "../../../ui/src/dashboard/problems";
import {
  TASKS_LATER,
  targetChoices,
  targetWords,
  taskClock,
  taskWords,
  useTasks,
  whenWords,
} from "../../../ui/src/dashboard/tasks";
import { useTyped } from "../../../ui/src/standing/typed";
import { showSheet } from "../actionSheet";
import { colors } from "../theme";
import { Button, kit } from "./kit";

export function TasksPart({
  client,
  running,
  onOpenChat,
}: {
  client: AppClient;
  running: readonly RunningChat[];
  onOpenChat: (threadId: ThreadId, folder: FolderPath | null) => void;
}) {
  const { tasks, problem, edit } = useTasks(client);
  const [adding, setAdding] = useState(false);
  /** The task whose form is open, as it was then. */
  const [editing, setEditing] = useState<QueuedTask | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const port = client.port(TasksPort);
  const act = (work: Promise<unknown>): void => {
    setFailure(null);
    work.catch((caught: unknown) =>
      setFailure(problemWords(caught, TASKS_LATER, "change the task")),
    );
  };
  if (tasks === null)
    return (
      <View style={kit.part}>
        <Text style={kit.muted}>{problem ?? "Reading…"}</Text>
      </View>
    );
  const waiting = tasks.filter((task) => task.state === "waiting");
  const done = tasks.filter((task) => task.state !== "waiting");
  // The form stays when its task goes out meanwhile: it went with what was written in it.
  const gone = editing !== null && !waiting.some(({ id }) => id === editing.id) ? editing : null;
  const rows = gone === null ? waiting : [...waiting, gone];
  return (
    <View style={kit.part}>
      {rows.length === 0 && !adding ? (
        <Text style={kit.muted}>
          No task waits. A task is a message for a chat, sent as soon as the chat is free, after its
          window resets, or at a time.
        </Text>
      ) : null}
      {rows.map((task, index) =>
        editing?.id === task.id ? (
          <TaskForm
            key={task.id}
            running={running}
            task={task}
            {...(gone === null
              ? {}
              : {
                  left: done.some(({ id }) => id === gone.id)
                    ? "This task was sent meanwhile, as it was before."
                    : "This task was removed meanwhile.",
                })}
            onCancel={() => setEditing(null)}
            onSave={async ({ text, target, name, when }) => {
              const label = name === null ? {} : { label: name };
              if (gone === null) await port.update({ id: task.id, text, when });
              else await addTask(client, { text, target, when, ...label });
              // Another one's form may be open by now, with what is being written in it.
              setEditing((now) => (now?.id === task.id ? null : now));
            }}
          />
        ) : (
          <View
            key={task.id}
            style={kit.card}
            accessibilityLabel={`Task: ${taskWords(task.text).text}`}
          >
            <TaskText text={task.text} />
            <Text style={kit.note}>
              {targetWords(task, running)} · {whenWords(task)}
            </Text>
            <View style={styles.buttons}>
              <Button
                label="↑"
                accessibilityLabel="Move up"
                disabled={index === 0}
                onPress={() => act(edit.move(task.id, waiting[index - 1]?.id ?? null))}
              />
              <Button
                label="↓"
                accessibilityLabel="Move down"
                disabled={index === waiting.length - 1}
                onPress={() => act(edit.move(task.id, waiting[index + 2]?.id ?? null))}
              />
              <Button
                label="Send now"
                disabled={task.when.kind === "free"}
                onPress={() => act(edit.sendNow(task.id))}
              />
              <Button
                label="Edit"
                accessibilityLabel="Edit task"
                onPress={() => setEditing(task)}
              />
              <Button
                label="Remove"
                accessibilityLabel="Remove task"
                onPress={() => act(edit.remove(task.id))}
              />
            </View>
          </View>
        ),
      )}
      {adding ? (
        <TaskForm
          running={running}
          onCancel={() => setAdding(false)}
          onSave={async ({ text, target, name, when }) => {
            const label = name === null ? {} : { label: name };
            await addTask(client, { text, target, when, ...label });
            setAdding(false);
          }}
        />
      ) : (
        <View style={kit.row}>
          <Button label="New task" primary onPress={() => setAdding(true)} />
        </View>
      )}
      {failure === null ? null : <Text style={kit.problem}>{failure}</Text>}
      {done.length > 0 ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showDone }}
            onPress={() => setShowDone(!showDone)}
            hitSlop={8}
          >
            <Text style={kit.muted}>
              {showDone ? "▾" : "▸"} Sent and failed ({done.length})
            </Text>
          </Pressable>
          {showDone
            ? done.map((task) => (
                <View key={task.id} style={styles.doneRow}>
                  <View style={kit.grow}>
                    <Text style={kit.text} numberOfLines={1}>
                      {lineText(task.text)}
                    </Text>
                    <Text style={task.state === "failed" ? kit.problem : kit.note}>
                      {task.state === "failed"
                        ? `Not sent: ${task.problem ?? "the chat could not take it"}`
                        : `Sent to ${targetWords(task, running)}${task.sentAt === null ? "" : ` · ${taskClock.format(task.sentAt)}`}`}
                    </Text>
                  </View>
                  {task.state === "sent" && task.sentTo !== null ? (
                    <Button
                      label="Open chat"
                      onPress={() => {
                        if (task.sentTo !== null)
                          onOpenChat(
                            task.sentTo,
                            task.target.kind === "new" ? task.target.folder : null,
                          );
                      }}
                    />
                  ) : null}
                  <Button
                    label="Remove"
                    accessibilityLabel="Remove task"
                    onPress={() => act(edit.remove(task.id))}
                  />
                </View>
              ))
            : null}
        </>
      ) : null}
    </View>
  );
}

/** A waiting task's message: a notice's heading over its text. */
function TaskText({ text }: { text: string }) {
  const words = taskWords(text);
  return (
    <>
      {words.heading === null ? null : <Text style={styles.heading}>{words.heading}</Text>}
      <Text style={kit.text} numberOfLines={3}>
        {words.text}
      </Text>
    </>
  );
}

/** A sent or failed task's message on one line: a notice's heading before its text. */
const lineText = (text: string): string => {
  const words = taskWords(text);
  return words.heading === null ? words.text : `${words.heading}: ${words.text}`;
};

type Goes = { kind: "free" } | { kind: "reset" } | { kind: "at"; at: number | null };

/** The form of a new task (its chat picked here) or of a waiting one (its message and when it goes). */
function TaskForm({
  running,
  task,
  left,
  onSave,
  onCancel,
}: {
  running: readonly RunningChat[];
  task?: QueuedTask;
  /** Why the task is not in the queue any more: saved, it is a new one. */
  left?: string;
  onSave: (args: {
    text: string;
    target: TaskTarget;
    name: string | null;
    when: TaskWhen;
  }) => Promise<void>;
  onCancel: () => void;
}) {
  const choices = targetChoices(running);
  // A notice is edited as its text; saving puts it back in its block, so it still reaches the chat as a notice.
  const notice = task === undefined ? null : taskWords(task.text);
  // Kept while the app runs: the form goes with its page, at a slip of the finger too.
  const [typed, setText] = useTyped<string>(`task:${task?.id ?? "new"}`);
  const text = typed ?? notice?.text ?? "";
  const [picked, setPicked] = useState("");
  // The first one to begin with, also where the form is open before the chats are read.
  const first = choices[0]?.value;
  if (picked === "" && first !== undefined) setPicked(first);
  const [goes, setGoes] = useState<Goes>(
    task === undefined
      ? { kind: "free" }
      : task.when.kind === "at"
        ? { kind: "at", at: task.when.at }
        : { kind: task.when.kind },
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const choice = choices.find((each) => each.value === picked);
  const target = task?.target ?? choice?.target;
  const newChat = target?.kind === "new";

  const pickChat = () =>
    showSheet(
      {
        title: "For",
        options: [...choices.map((each) => each.label), "Cancel"],
        cancelButtonIndex: choices.length,
      },
      (index) => {
        const chosen = choices[index];
        if (chosen !== undefined) setPicked(chosen.value);
      },
    );

  const pickTime = () => {
    const quick = quickTimes(Date.now());
    showSheet(
      {
        title: "At a time",
        options: [...quick.map((each) => each.label), "Another time…", "Cancel"],
        cancelButtonIndex: quick.length + 1,
      },
      (index) => {
        const chosen = quick[index];
        if (chosen !== undefined) setGoes({ kind: "at", at: chosen.at });
        else if (index === quick.length)
          Alert.prompt(
            "At a time",
            "The day and time it goes, as 2026-12-24 18:30.",
            (typed) => {
              const at = fromLocalInput((typed ?? "").trim().replace(" ", "T"));
              if (at === null) setProblem("Pick the time it goes.");
              else {
                setProblem(null);
                setGoes({ kind: "at", at });
              }
            },
            "plain-text",
            // Starts at the time set, or an hour on, so a change is a digit or two: no empty field to type a date into.
            localInput(
              goes.kind === "at" && goes.at !== null ? goes.at : inAnHour(Date.now()),
            ).replace("T", " "),
            "numbers-and-punctuation",
          );
      },
    );
  };

  const save = async (): Promise<void> => {
    if (text.trim() === "") {
      setProblem("Write the message first.");
      return;
    }
    if (target === undefined) {
      setProblem("Open a chat first: a task goes to a running chat, or a new chat in its folder.");
      return;
    }
    let when: TaskWhen;
    if (goes.kind === "at") {
      if (goes.at === null) {
        setProblem("Pick the time it goes.");
        return;
      }
      when = { kind: "at", at: goes.at };
    } else when = { kind: newChat && goes.kind === "reset" ? "free" : goes.kind };
    setSaving(true);
    setProblem(null);
    try {
      await onSave({
        text: notice?.source != null ? withAppNotice(notice.source, text.trim()) : text.trim(),
        target,
        name: task?.label ?? choice?.name ?? null,
        when,
      });
      setText(null);
    } catch (failure) {
      setProblem(problemWords(failure, TASKS_LATER, "queue the task"));
      setSaving(false);
    }
  };

  const shown: Goes["kind"] = newChat && goes.kind === "reset" ? "free" : goes.kind;
  const option = (kind: Goes["kind"], label: string, onPress: () => void) => (
    <Pressable
      key={kind}
      accessibilityRole="radio"
      accessibilityState={{ checked: shown === kind }}
      accessibilityLabel={label}
      // The message is written by then: the keyboard goes, so Queue it below shows.
      onPress={() => {
        Keyboard.dismiss();
        onPress();
      }}
      style={styles.option}
    >
      <Text style={styles.radio}>{shown === kind ? "◉" : "○"}</Text>
      <Text style={[kit.text, kit.grow]}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={kit.card} accessibilityLabel={task === undefined ? "New task" : "Edit task"}>
      <Text style={kit.note}>
        {notice?.heading != null ? `Message · ${notice.heading}` : "Message"}
      </Text>
      <TextInput
        style={styles.input}
        value={text}
        onChangeText={setText}
        multiline
        maxLength={TASK_TEXT_MAX}
        accessibilityLabel="Message"
        testID="task-message"
        placeholder="The message for the chat"
        placeholderTextColor={colors.muted}
      />
      {task === undefined ? (
        choices.length === 0 ? (
          <Text style={kit.muted}>For: no running chat: open one first</Text>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Chat"
            onPress={pickChat}
            style={styles.option}
          >
            <Text style={kit.muted}>For</Text>
            <Text style={[kit.text, kit.grow]} numberOfLines={1}>
              {choice?.label ?? ""} ▾
            </Text>
          </Pressable>
        )
      ) : null}
      <Text style={kit.note}>It goes</Text>
      {option("free", "As soon as the chat is free", () => setGoes({ kind: "free" }))}
      {newChat
        ? null
        : option("reset", "After its provider's 5-hour window resets", () =>
            setGoes({ kind: "reset" }),
          )}
      {option(
        "at",
        goes.kind === "at" && goes.at !== null ? `At a time: ${timeWords(goes.at)}` : "At a time",
        pickTime,
      )}
      <Text style={kit.note}>
        A task goes only while its chat is free: no turn running, not paused, not held by a usage
        rule. A chat's tasks go one at a time, in the order of this list.
      </Text>
      {left === undefined ? null : <Text style={kit.problem}>{left}</Text>}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
      <View style={kit.row}>
        <Button
          label={
            task === undefined
              ? "Queue it"
              : left === undefined
                ? "Save task"
                : "Queue it as a new task"
          }
          primary
          disabled={saving}
          onPress={() => void save()}
        />
        <Button
          label="Cancel"
          onPress={() => {
            setText(null);
            onCancel();
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  heading: { color: colors.muted, fontSize: 12, fontWeight: "600" },
  doneRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  input: {
    minHeight: 72,
    maxHeight: 180,
    color: colors.text,
    fontSize: 16,
    padding: 10,
    borderRadius: 10,
    backgroundColor: colors.background,
    textAlignVertical: "top",
  },
  option: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 40 },
  radio: { color: colors.accent, fontSize: 18 },
});
