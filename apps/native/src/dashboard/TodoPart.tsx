/**
 * The dashboard's to-do list (D7, `apps/ui/src/dashboard/TodoSection.tsx`): one list for you and your chats' agents,
 * kept on the server. Add an item to a list; tick it off; To do, Done or All, and a search; each item's ⋯ starts it
 * (Doing), moves it, edits its title, notes, list, due day and where it stands, or removes it. The newest change says
 * who made it, with Undo; All changes lists the rest; Copy as Markdown copies the list as it shows. Copy in SiYuan keeps
 * a copy at the end of a SiYuan page.
 */

import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  type ThreadId,
  TODO_DEFAULT_LIST,
  TODO_LIST_NAME_MAX,
  TODO_NOTES_MAX,
  TODO_TITLE_MAX,
  type TodoItem,
  type TodoMirror,
  type TodoState,
  TodosPort,
} from "@omp-app/contracts";
import * as Clipboard from "expo-clipboard";
import { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { atMoment, moment } from "../../../ui/src/clock";
import { useAddTodo } from "../../../ui/src/dashboard/addTodo";
import { problemWords } from "../../../ui/src/dashboard/problems";
import {
  authorWords,
  changedFields,
  changeWords,
  copyWords,
  dayWords,
  listMarkdown,
  listsOf,
  overdue,
  SHOWS,
  type Show,
  shows,
  TODOS_LATER,
  type TodoFields,
  useTodos,
  withEdited,
} from "../../../ui/src/dashboard/todos";
import { useTyped } from "../../../ui/src/standing/typed";
import { showSheet } from "../actionSheet";
import { LateCorrection } from "../lateCorrection";
import { SearchField } from "../SearchField";
import { colors } from "../theme";
import { Button, Heading, kit } from "./kit";

type Fields = Partial<Pick<TodoItem, "title" | "notes" | "list" | "due" | "state">>;

/** Picks a list: one in use, or another typed. */
function pickList(lists: readonly string[], title: string, onPick: (list: string) => void): void {
  showSheet(
    { title, options: [...lists, "Another list…", "Cancel"], cancelButtonIndex: lists.length + 1 },
    (index) => {
      const chosen = lists[index];
      if (chosen !== undefined) onPick(chosen);
      else if (index === lists.length)
        Alert.prompt(title, undefined, (typed) => {
          const name = (typed ?? "").trim().slice(0, TODO_LIST_NAME_MAX);
          if (name !== "") onPick(name);
        });
    },
  );
}

export function TodoPart({
  client,
  onOpenChat,
}: {
  client: AppClient;
  onOpenChat: (threadId: ThreadId, folder: FolderPath | null) => void;
}) {
  const { board, changes, problem, edit, undo, undoing } = useTodos(client);
  const [show, setShow] = useState<Show>("open");
  const [search, setSearch] = useState("");
  const [title, setTitle] = useState("");
  const [late] = useState(() => new LateCorrection());
  const [list, setList] = useState(TODO_DEFAULT_LIST);
  /** The item whose editor is open, as it was then. */
  const [editing, setEditing] = useState<TodoItem | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2_000);
    return () => clearTimeout(timer);
  }, [copied]);
  const { adding, add: addTodo, again, drop } = useAddTodo(client);
  const todos = client.port(TodosPort);
  const attempt = useCallback((work: Promise<unknown>, action: string): void => {
    setFailed(null);
    work.catch((failure: unknown) => setFailed(problemWords(failure, TODOS_LATER, action)));
  }, []);

  const items = board?.items ?? [];
  const lists = board?.lists ?? [TODO_DEFAULT_LIST];
  const needle = search.trim().toLowerCase();
  const matches = (item: TodoItem): boolean =>
    needle === "" ||
    item.title.toLowerCase().includes(needle) ||
    item.notes.toLowerCase().includes(needle) ||
    item.list.toLowerCase().includes(needle);
  const shown = withEdited(items, editing).filter(
    (item) => item.id === editing?.id || (shows(show, item.state) && matches(item)),
  );
  const openCount = items.filter((item) => item.state === "open" || item.state === "doing").length;
  const newest = changes[0];

  const add = (): void => {
    addTodo(title, list);
    late.took(title);
    setTitle("");
  };
  /** Moves an item one place up or down among the items its list shows now. */
  const move = (item: TodoItem, inList: readonly TodoItem[], step: -1 | 1): void => {
    const at = inList.indexOf(item);
    const neighbour = inList[at + step];
    if (neighbour === undefined) return;
    const before = step === -1 ? neighbour.id : (inList[at + 2]?.id ?? null);
    attempt(edit.move(item.id, before), "move it");
  };

  return (
    <View style={kit.part}>
      <View style={kit.card} accessibilityLabel="Add a to-do">
        <TextInput
          testID="todo-title"
          style={styles.input}
          value={title}
          onChangeText={(next) => {
            if (title !== "" || !late.is(next)) setTitle(next);
          }}
          maxLength={TODO_TITLE_MAX}
          placeholder="Add a to-do"
          accessibilityLabel="New to-do"
          placeholderTextColor={colors.muted}
          returnKeyType="done"
          onSubmitEditing={add}
        />
        <View style={kit.row}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`To the list: ${list}`}
            onPress={() => pickList(lists, "To the list", setList)}
            style={kit.grow}
          >
            {/* "List: To do", not "To To do": the default list is called "To do" (round 14 on the phone). */}
            <Text style={kit.muted}>List: {list} ▾</Text>
          </Pressable>
          <Button label="Add" primary disabled={title.trim() === ""} onPress={add} />
        </View>
      </View>
      {adding.map((todo) => (
        <View key={todo.key} style={kit.row}>
          <Text style={[todo.problem === null ? kit.muted : kit.problem, kit.grow]}>
            {todo.title}: {todo.problem ?? "adding…"}
          </Text>
          {todo.problem === null ? null : (
            <>
              <Button label="Add again" onPress={() => again(todo)} />
              <Button label="Drop" onPress={() => drop(todo)} />
            </>
          )}
        </View>
      ))}
      <View style={kit.row} accessibilityLabel="Show">
        {SHOWS.map((each) => (
          <Pressable
            key={each.id}
            accessibilityRole="button"
            accessibilityState={{ selected: each.id === show }}
            onPress={() => setShow(each.id)}
            style={[styles.toggle, each.id === show && styles.toggleOn]}
          >
            <Text style={[kit.muted, each.id === show && styles.toggleOnText]}>{each.label}</Text>
          </Pressable>
        ))}
        <View style={kit.grow} />
        <Text style={kit.note}>{openCount} to do</Text>
      </View>
      <SearchField words="Search the list" onQuery={setSearch} />
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
      {failed === null ? null : <Text style={kit.problem}>{failed}</Text>}
      {board !== null && shown.length === 0 ? (
        <Text style={kit.muted}>
          {needle !== ""
            ? `Nothing in the list matches “${search.trim()}”.`
            : show === "done"
              ? "Nothing done yet."
              : "Nothing to do. Add what's next above; your chats can add to it too."}
        </Text>
      ) : null}
      {listsOf(lists, shown).map((name) => {
        const inList = shown.filter((item) => item.list === name);
        if (inList.length === 0) return null;
        return (
          <View key={name} accessibilityLabel={name}>
            <Text style={styles.listName}>{name}</Text>
            {inList.map((item, index) =>
              editing?.id === item.id ? (
                <TodoEditor
                  key={item.id}
                  item={item}
                  lists={lists}
                  onCancel={() => setEditing(null)}
                  onSave={(typed, opened) => {
                    setEditing(null);
                    // One removed meanwhile is added again.
                    const saved = items.some(({ id }) => id === item.id)
                      ? edit.update(item.id, changedFields(opened, typed))
                      : todos.add({ ...typed, chat: item.chat });
                    attempt(saved, "change it");
                    return saved;
                  }}
                />
              ) : (
                <TodoRow
                  key={item.id}
                  item={item}
                  first={index === 0}
                  last={index === inList.length - 1}
                  onChange={(fields) => attempt(edit.update(item.id, fields), "change it")}
                  onMove={(step) => move(item, inList, step)}
                  onRemove={() => attempt(edit.remove(item.id), "remove it")}
                  onEdit={() => setEditing(item)}
                  onOpenChat={onOpenChat}
                />
              ),
            )}
          </View>
        );
      })}
      {newest === undefined ? null : (
        <View style={styles.changes}>
          <Text style={kit.note}>
            {authorWords(newest.author)} {changeWords(newest)} “{newest.title}”{" "}
            {atMoment(newest.at)}
          </Text>
          <View style={kit.row}>
            <Button
              label="Undo"
              disabled={undoing}
              onPress={() => attempt(undo(newest.id), "take it back")}
            />
            <Button
              label={copied ? "Copied" : "Copy as Markdown"}
              onPress={() =>
                attempt(
                  Clipboard.setStringAsync(listMarkdown(shown, lists)).then(() => setCopied(true)),
                  "copy the list",
                )
              }
            />
            <Button
              label={historyOpen ? "Hide the changes" : "All changes"}
              onPress={() => setHistoryOpen((open) => !open)}
            />
          </View>
          {historyOpen
            ? changes.slice(0, 50).map((change) => (
                <View
                  key={change.id}
                  style={styles.change}
                  accessibilityLabel="Changes, newest first"
                >
                  <Text style={[kit.note, kit.grow]}>
                    {authorWords(change.author)} {changeWords(change)} “{change.title}” ·{" "}
                    {moment(change.at)}
                  </Text>
                  <Button
                    label="Undo"
                    accessibilityLabel={`Undo: ${authorWords(change.author)} ${changeWords(change)} “${change.title}”`}
                    disabled={undoing}
                    onPress={() => attempt(undo(change.id), "take it back")}
                  />
                </View>
              ))
            : null}
        </View>
      )}
      <SiyuanCopy client={client} revision={board?.revision ?? 0} />
    </View>
  );
}

function TodoRow({
  item,
  first,
  last,
  onChange,
  onMove,
  onRemove,
  onEdit,
  onOpenChat,
}: {
  item: TodoItem;
  first: boolean;
  last: boolean;
  onChange: (fields: Fields) => void;
  onMove: (step: -1 | 1) => void;
  onRemove: () => void;
  onEdit: () => void;
  onOpenChat: (threadId: ThreadId, folder: FolderPath | null) => void;
}) {
  const done = item.state === "done";
  const dropped = item.state === "dropped";
  const byChat = item.createdBy.kind === "chat" ? item.createdBy : null;
  const chat = item.chat;
  const more = () => {
    const options: { label: string; act: () => void; destructive?: boolean }[] = [
      {
        label: item.state === "doing" ? "Stop doing it" : "Start it",
        act: () => onChange({ state: item.state === "doing" ? "open" : "doing" }),
      },
      ...(first ? [] : [{ label: "Move up", act: () => onMove(-1) }]),
      ...(last ? [] : [{ label: "Move down", act: () => onMove(1) }]),
      { label: "Edit", act: onEdit },
      { label: "Remove", act: onRemove, destructive: true },
    ];
    showSheet(
      {
        title: item.title,
        options: [...options.map((option) => option.label), "Cancel"],
        cancelButtonIndex: options.length,
        destructiveButtonIndex: options.findIndex((option) => option.destructive === true),
      },
      (index) => options[index]?.act(),
    );
  };
  return (
    <View style={styles.row} accessibilityLabel={item.title}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: done }}
        accessibilityLabel={`Done: ${item.title}`}
        onPress={() => onChange({ state: done ? "open" : "done" })}
        hitSlop={8}
      >
        <Text style={[styles.check, done && styles.checked]}>{done ? "☑" : "☐"}</Text>
      </Pressable>
      <View style={styles.rowText}>
        <Text style={[kit.text, (done || dropped) && styles.struck]}>{item.title}</Text>
        <View style={styles.badges}>
          {item.state === "doing" ? <Text style={styles.doing}>Doing</Text> : null}
          {dropped ? <Text style={kit.note}>Dropped</Text> : null}
          {item.due === null ? null : (
            <Text style={[kit.note, !done && overdue(item.due) && styles.late]}>
              Due {dayWords(item.due)}
            </Text>
          )}
          {item.notes === "" ? null : <Text style={kit.note}>Notes</Text>}
          {byChat === null ? null : (
            <Text style={kit.note}>Added by {byChat.title ?? "a chat"}</Text>
          )}
          {chat === null ? null : (
            <Pressable
              accessibilityRole="link"
              onPress={() => onOpenChat(chat.threadId, chat.folder)}
              hitSlop={6}
            >
              <Text style={styles.link}>
                Open {chat.title === null ? "its chat" : `“${chat.title}”`}
              </Text>
            </Pressable>
          )}
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`More for ${item.title}`}
        onPress={more}
        hitSlop={8}
      >
        <Text style={styles.more}>⋯</Text>
      </Pressable>
    </View>
  );
}

const STANDS: readonly (readonly [TodoState, string])[] = [
  ["open", "To do"],
  ["doing", "Doing"],
  ["done", "Done"],
  ["dropped", "Dropped"],
];

interface TypedTodo {
  /** The item as the editor was opened on it: what differs from it was changed here. */
  readonly opened: TodoItem;
  readonly title: string;
  readonly notes: string;
  readonly list: string;
  readonly due: string;
  readonly state: TodoState;
}

/** The editor of one item: title, notes, list, due day and where it stands. */
function TodoEditor({
  item,
  lists,
  onSave,
  onCancel,
}: {
  item: TodoItem;
  lists: readonly string[];
  /** `opened`: the item as the editor was opened on it; what is the same in both may have been changed by a chat meanwhile. */
  onSave: (typed: TodoFields, opened: TodoItem) => Promise<unknown>;
  onCancel: () => void;
}) {
  // Kept while the app runs: the editor goes with its page, at a slip of the finger too.
  const [typed, setTyped] = useTyped<TypedTodo>(`todo:${item.id}`);
  const [shown] = useState(() => ({ ...item, due: item.due ?? "", opened: item }));
  const { opened, title, notes, list, due, state } = typed ?? shown;
  const type = (change: Partial<TypedTodo>) =>
    setTyped({ opened, title, notes, list, due, state, ...change });
  const dueOk = due.trim() === "" || /^\d{4}-\d{2}-\d{2}$/.test(due.trim());
  return (
    <View style={kit.card} accessibilityLabel={`Edit ${item.title}`}>
      <Text style={kit.note}>Title</Text>
      <TextInput
        style={styles.input}
        value={title}
        onChangeText={(title) => type({ title })}
        maxLength={TODO_TITLE_MAX}
        accessibilityLabel="Title"
      />
      <Text style={kit.note}>Notes</Text>
      <TextInput
        style={[styles.input, styles.notes]}
        value={notes}
        onChangeText={(notes) => type({ notes })}
        maxLength={TODO_NOTES_MAX}
        multiline
        accessibilityLabel="Notes"
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`List: ${list}`}
        onPress={() => pickList(lists, "List", (list) => type({ list }))}
      >
        <Text style={kit.muted}>List: {list} ▾</Text>
      </Pressable>
      <Text style={kit.note}>Due (as 2026-12-24; empty for none)</Text>
      <TextInput
        style={styles.input}
        value={due}
        onChangeText={(due) => type({ due })}
        placeholder="YYYY-MM-DD"
        placeholderTextColor={colors.muted}
        keyboardType="numbers-and-punctuation"
        accessibilityLabel="Due"
      />
      {dueOk ? null : <Text style={kit.problem}>Write the day as 2026-12-24.</Text>}
      <View style={kit.row} accessibilityLabel="Where it stands">
        {STANDS.map(([value, label]) => (
          <Pressable
            key={value}
            accessibilityRole="button"
            accessibilityState={{ selected: state === value }}
            onPress={() => type({ state: value })}
            style={[styles.toggle, state === value && styles.toggleOn]}
          >
            <Text style={[kit.muted, state === value && styles.toggleOnText]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      <View style={kit.row}>
        <Button
          label="Save"
          primary
          disabled={title.trim() === "" || !dueOk}
          onPress={() =>
            // Refused, it is there again at the next Edit.
            void onSave(
              {
                title: title.trim(),
                notes,
                list: list.trim() === "" ? TODO_DEFAULT_LIST : list.trim(),
                due: due.trim() === "" ? null : due.trim(),
                state,
              },
              opened,
            ).then(
              () => setTyped(null),
              () => undefined,
            )
          }
        />
        <Button
          label="Cancel"
          onPress={() => {
            setTyped(null);
            onCancel();
          }}
        />
      </View>
    </View>
  );
}

/**
 * The list's copy in SiYuan (D7): one block at the end of a page, rewritten after each change, its ticks read back.
 * The API token is sent to the server once and never shown again.
 */
function SiyuanCopy({ client, revision }: { client: AppClient; revision: number }) {
  const todos = client.port(TodosPort);
  const [mirror, setMirror] = useState<TodoMirror | null>(null);
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState("http://127.0.0.1:6806");
  const [token, setToken] = useState("");
  const [target, setTarget] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Read at first, and a moment after each change, when the copy has been written.
  useEffect(() => {
    let active = true;
    const read = (): void => {
      todos.mirror({}).then(
        (state) => {
          if (!active) return;
          setMirror(state);
          if (state.address !== null) setAddress(state.address);
          if (state.target !== null) setTarget(state.target);
        },
        () => undefined,
      );
    };
    const timer = setTimeout(read, revision === 0 ? 0 : 4_000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [todos, revision]);
  if (mirror === null) return null;
  const save = (): void => {
    setSaving(true);
    setProblem(null);
    todos
      .setMirror({
        address: address.trim(),
        target: target.trim(),
        ...(token.trim() === "" ? {} : { token: token.trim() }),
      })
      .then(
        (state) => {
          setMirror(state);
          setToken("");
          if (state.lastWrite?.ok === true) setOpen(false);
        },
        (failure: unknown) => setProblem(problemWords(failure, TODOS_LATER, "set the copy")),
      )
      .finally(() => setSaving(false));
  };
  const turnOff = (): void => {
    setProblem(null);
    todos
      .setMirror({ off: true })
      .then(setMirror, (failure: unknown) =>
        setProblem(problemWords(failure, TODOS_LATER, "turn the copy off")),
      );
  };
  return (
    <View style={styles.changes} accessibilityLabel="Copy in SiYuan">
      <Heading
        right={
          <Button
            label={open ? "Close" : mirror.target === null ? "Set it up" : "Change"}
            onPress={() => setOpen((now) => !now)}
          />
        }
      >
        <Text style={kit.muted}>Copy in SiYuan: {copyWords(mirror)}</Text>
      </Heading>
      {open ? (
        <View style={kit.card} accessibilityLabel="The copy in SiYuan">
          <Text style={kit.note}>
            The list is copied to the end of a SiYuan page as one block, rewritten after each
            change; ticks made there count here. The API token is in SiYuan's Settings, under About;
            it stays on this server.
          </Text>
          <Text style={kit.note}>SiYuan's address</Text>
          <TextInput
            style={styles.input}
            value={address}
            onChangeText={setAddress}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            accessibilityLabel="SiYuan's address"
          />
          <Text style={kit.note}>API token</Text>
          <TextInput
            style={styles.input}
            value={token}
            onChangeText={setToken}
            secureTextEntry
            // As the hidden fields of the settings (`Field`).
            textContentType="oneTimeCode"
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={mirror.tokenSaved ? "Saved; type a new one to change it" : ""}
            placeholderTextColor={colors.muted}
            accessibilityLabel="API token"
          />
          <Text style={kit.note}>The page's id (its block id, as Copy ID gives it)</Text>
          <TextInput
            style={styles.input}
            value={target}
            onChangeText={setTarget}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="20240101120000-abcdefg"
            placeholderTextColor={colors.muted}
            accessibilityLabel="The page's id"
          />
          {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
          <View style={kit.row}>
            <Button
              label={saving ? "Writing…" : "Save and write it"}
              primary
              disabled={
                saving ||
                target.trim() === "" ||
                address.trim() === "" ||
                (!mirror.tokenSaved && token.trim() === "")
              }
              onPress={save}
            />
            {mirror.target === null ? null : <Button label="Turn it off" onPress={turnOff} />}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  input: {
    color: colors.text,
    fontSize: 16,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: colors.background,
  },
  notes: { minHeight: 72, textAlignVertical: "top" },
  toggle: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: colors.surface,
  },
  toggleOn: { backgroundColor: colors.border },
  toggleOnText: { color: colors.text },
  listName: { color: colors.muted, fontSize: 13, fontWeight: "600", marginTop: 8, marginBottom: 2 },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  rowText: { flex: 1, gap: 2 },
  check: { color: colors.muted, fontSize: 20, lineHeight: 22 },
  checked: { color: colors.accent },
  struck: { color: colors.muted, textDecorationLine: "line-through" },
  badges: { flexDirection: "row", flexWrap: "wrap", columnGap: 8 },
  doing: { color: colors.accent, fontSize: 12 },
  late: { color: colors.danger },
  link: { color: colors.accent, fontSize: 12 },
  more: { color: colors.muted, fontSize: 20, paddingHorizontal: 4 },
  changes: {
    gap: 8,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  change: { flexDirection: "row", alignItems: "center", gap: 8 },
});
