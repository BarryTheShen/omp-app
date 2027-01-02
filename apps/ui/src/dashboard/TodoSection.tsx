import type { AppClient } from "@omp-app/client";
import {
  TODO_DEFAULT_LIST,
  TODO_LIST_NAME_MAX,
  TODO_NOTES_MAX,
  TODO_TITLE_MAX,
  type TodoItem,
  type TodoMirror,
  type TodoState,
  TodosPort,
} from "@omp-app/contracts";
import { cn } from "cn";
import { ArrowDown, ArrowUp, Ellipsis, Pencil, Play, Square, Trash2 } from "lucide-react";
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { ChatTarget } from "../chat/controller";
import { writeClipboard } from "../clipboard";
import { atMoment, begun, moment } from "../clock";
import { usePhone } from "../phone";
import { useTyped } from "../standing/typed";
import { useAddTodo } from "./addTodo";
import { problemWords } from "./problems";
import {
  authorWords,
  changedFields,
  changeWords,
  copyWords,
  dayWords,
  TODOS_LATER as LATER,
  listMarkdown,
  listsOf,
  overdue,
  SHOWS,
  type Show,
  shows,
  type TodoFields,
  useTodos,
  withEdited,
} from "./todos";

/** The editor of one item: title, notes, list, due day and where it stands. */
function TodoEditor({
  item,
  gone,
  lists,
  onSave,
  onCancel,
}: {
  /** The item as it was when the editor opened. */
  readonly item: TodoItem;
  /** It was removed since: what is written here can only be added again. */
  readonly gone: boolean;
  readonly lists: readonly string[];
  /** Answers once the server has it; the editor stays as it is until then. */
  readonly onSave: (fields: TodoFields) => Promise<unknown>;
  readonly onCancel: () => void;
}): ReactNode {
  // Kept until it is saved or cancelled, as on the phone: only what was changed, over the item as it opens again.
  const [typed, setTyped] = useTyped<Partial<TodoFields>>(`todo:${item.id}`);
  const { title, notes, list, due, state } = { ...item, ...typed };
  const type = (change: Partial<TodoFields>): void => setTyped((now) => ({ ...now, ...change }));
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  const close = (): void => {
    setTyped(null);
    onCancel();
  };
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (title.trim() === "" || saving) return;
    setSaving(true);
    setProblem(null);
    onSave({
      title: title.trim(),
      notes,
      list: list.trim() === "" ? TODO_DEFAULT_LIST : list.trim(),
      due,
      state,
    }).then(close, (failure: unknown) => {
      setSaving(false);
      setProblem(problemWords(failure, LATER, "save the item"));
    });
  };
  return (
    <form
      aria-label={`Edit ${item.title}`}
      onSubmit={submit}
      className="mb-2 ml-7 flex flex-col gap-2 rounded-md border border-l2 bg-l1 p-2"
    >
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-title`} className="text-xs text-t3">
          Title
        </label>
        <Input
          id={`${id}-title`}
          value={title}
          maxLength={TODO_TITLE_MAX}
          onChange={(event) => type({ title: event.target.value })}
          className="max-sm:h-11"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-notes`} className="text-xs text-t3">
          Notes
        </label>
        <Textarea
          id={`${id}-notes`}
          value={notes}
          maxLength={TODO_NOTES_MAX}
          rows={3}
          onChange={(event) => type({ notes: event.target.value })}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <div className="flex min-w-40 flex-1 flex-col gap-1">
          <label htmlFor={`${id}-list`} className="text-xs text-t3">
            List
          </label>
          <Input
            id={`${id}-list`}
            value={list}
            list={`${id}-lists`}
            maxLength={TODO_LIST_NAME_MAX}
            onChange={(event) => type({ list: event.target.value })}
            className="max-sm:h-11"
          />
          <datalist id={`${id}-lists`}>
            {lists.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-due`} className="text-xs text-t3">
            Due
          </label>
          <Input
            id={`${id}-due`}
            type="date"
            value={due ?? ""}
            onChange={(event) =>
              type({ due: event.target.value === "" ? null : event.target.value })
            }
            className="max-sm:h-11"
          />
        </div>
      </div>
      <ToggleGroup
        aria-label="Status"
        size="sm"
        spacing={0.5}
        className="self-start rounded-lg border border-l2 p-0.5"
        value={[state]}
        onValueChange={(next: string[]) => {
          if (next[0] !== undefined) type({ state: next[0] as TodoState });
        }}
      >
        {(
          [
            ["open", "To do"],
            ["doing", "Doing"],
            ["done", "Done"],
            ["dropped", "Canceled"],
          ] as const
        ).map(([value, label]) => (
          <ToggleGroupItem
            key={value}
            value={value}
            className="h-7 px-2 text-xs text-t3 aria-pressed:bg-l2 aria-pressed:text-t1 max-sm:h-11"
          >
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {gone && <p className="text-xs text-warn-ink">This item was removed in the meantime.</p>}
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          type="submit"
          size="sm"
          className="max-sm:h-11"
          disabled={title.trim() === "" || saving}
        >
          {gone ? "Add again" : saving ? "Saving…" : "Save"}
        </Button>
        <Button type="button" size="sm" variant="ghost" className="max-sm:h-11" onClick={close}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** One item: its tick, its title, what stands beside it, and its buttons. */
function TodoRow({
  item,
  first,
  last,
  edited,
  gone,
  lists,
  onChange,
  onSave,
  onMove,
  onRemove,
  onEdit,
  onOpenChat,
}: {
  readonly item: TodoItem;
  readonly first: boolean;
  readonly last: boolean;
  /** The item as its editor opened with it; null while it is not edited. */
  readonly edited: TodoItem | null;
  /** It is not in the list any more, and stands here only for its editor. */
  readonly gone: boolean;
  readonly lists: readonly string[];
  readonly onChange: (fields: Partial<TodoFields>) => void;
  readonly onSave: (fields: TodoFields) => Promise<unknown>;
  readonly onMove: (step: -1 | 1) => void;
  readonly onRemove: () => void;
  readonly onEdit: (editing: boolean) => void;
  readonly onOpenChat?: (target: ChatTarget) => void;
}): ReactNode {
  const editing = edited !== null;
  const done = item.state === "done";
  const dropped = item.state === "dropped";
  const byChat = item.createdBy.kind === "chat" ? item.createdBy : null;
  const chat = item.chat;
  const phone = usePhone();
  const icon = "size-7 text-t3 hover:text-t1 tablet:size-11";
  const startWords =
    item.state === "doing" ? `Stop working on ${item.title}` : `Start ${item.title}`;
  const start = (): void => onChange({ state: item.state === "doing" ? "open" : "doing" });
  return (
    <li aria-label={item.title} className="group border-b border-l2 last:border-b-0">
      <div className="flex items-start gap-2 py-1.5">
        <Checkbox
          checked={done}
          aria-label={`Done: ${item.title}`}
          className="mt-0.5"
          onCheckedChange={(checked) => onChange({ state: checked ? "done" : "open" })}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span
            className={cn(
              "text-sm break-words text-t1",
              (done || dropped) && "text-t3 line-through",
            )}
          >
            {item.title}
          </span>
          <span className="flex flex-wrap gap-x-2 text-xs text-t3">
            {item.state === "doing" && <span className="text-accent-ink">Doing</span>}
            {dropped && <span>Canceled</span>}
            {item.due !== null && (
              <span className={cn(!done && overdue(item.due) && "text-bad-ink")}>
                Due {dayWords(item.due)}
              </span>
            )}
            {item.notes !== "" && <span>Notes</span>}
            {byChat !== null && <span>Added by {byChat.title ?? "a chat"}</span>}
            {chat !== null && onOpenChat !== undefined && (
              <button
                type="button"
                className="text-accent-ink underline-offset-2 hover:underline max-sm:min-h-11"
                onClick={() =>
                  onOpenChat({
                    kind: "existing",
                    threadId: chat.threadId,
                    sessionFile: null,
                    ...(chat.folder === null ? {} : { folder: chat.folder }),
                  })
                }
              >
                Open {chat.title === null ? "the chat" : `“${chat.title}”`}
              </button>
            )}
          </span>
        </div>
        {phone ? (
          // A phone's row keeps its width for the title: its actions are one menu, a sheet from the foot.
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`More for ${item.title}`}
              className="grid size-11 shrink-0 place-items-center rounded-md text-t3 outline-none data-popup-open:bg-l2 data-popup-open:text-t1"
            >
              <Ellipsis className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-auto">
              {!done && !dropped && (
                <DropdownMenuItem onClick={start}>
                  {item.state === "doing" ? <Square /> : <Play />}
                  {item.state === "doing" ? "Stop working" : "Start"}
                </DropdownMenuItem>
              )}
              {!first && (
                <DropdownMenuItem onClick={() => onMove(-1)}>
                  <ArrowUp />
                  Move up
                </DropdownMenuItem>
              )}
              {!last && (
                <DropdownMenuItem onClick={() => onMove(1)}>
                  <ArrowDown />
                  Move down
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => onEdit(!editing)}>
                <Pencil />
                Edit
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={onRemove}>
                <Trash2 />
                Remove
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <span className="flex shrink-0 gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
            {!done && !dropped && (
              <Button
                variant="ghost"
                size="icon-sm"
                className={icon}
                aria-label={startWords}
                onClick={start}
              >
                {item.state === "doing" ? <Square /> : <Play />}
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              className={icon}
              aria-label={`Move ${item.title} up`}
              disabled={first}
              onClick={() => onMove(-1)}
            >
              <ArrowUp />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              className={icon}
              aria-label={`Move ${item.title} down`}
              disabled={last}
              onClick={() => onMove(1)}
            >
              <ArrowDown />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              className={icon}
              aria-label={`Edit ${item.title}`}
              aria-expanded={editing}
              onClick={() => onEdit(!editing)}
            >
              <Pencil />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              className={icon}
              aria-label={`Remove ${item.title}`}
              onClick={onRemove}
            >
              <Trash2 />
            </Button>
          </span>
        )}
      </div>
      {edited !== null && (
        <TodoEditor
          item={edited}
          gone={gone}
          lists={lists}
          onSave={onSave}
          onCancel={() => onEdit(false)}
        />
      )}
    </li>
  );
}

/**
 * The to-do list (D7): one list for you and your chats' agents, kept on the server, beside each chat's own todos. Add
 * to it, tick things off, start, edit, order and remove them; each change says who made it and can be taken back.
 */
export function TodoSection({
  client,
  onOpenChat,
}: {
  readonly client: AppClient;
  readonly onOpenChat?: (target: ChatTarget) => void;
}): ReactNode {
  const { board, changes, problem, edit, undo, undoing } = useTodos(client);
  const [show, setShow] = useState<Show>("open");
  const [search, setSearch] = useState("");
  const [typedTitle, setTitle] = useTyped<string>("todo:new");
  const title = typedTitle ?? "";
  const [list, setList] = useState(TODO_DEFAULT_LIST);
  /** The item whose editor is open, as it was then. */
  const [editing, setEditing] = useState<TodoItem | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  /** "Copied" shows for a moment after the list is copied. */
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2_000);
    return () => clearTimeout(timer);
  }, [copied]);
  const id = useId();
  const { adding, add: addTodo, again, drop } = useAddTodo(client);
  const todos = client.port(TodosPort);
  const attempt = useCallback((work: Promise<unknown>, action: string): void => {
    setFailed(null);
    work.catch((failure: unknown) => setFailed(problemWords(failure, LATER, action)));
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

  const add = (event: FormEvent): void => {
    event.preventDefault();
    addTodo(title, list);
    setTitle(null);
  };
  const save = (item: TodoItem, typed: TodoFields): Promise<unknown> => {
    if (!items.some(({ id }) => id === item.id)) {
      return todos.add({ ...typed, chat: item.chat });
    }
    const fields = changedFields(editing ?? item, typed);
    return Object.keys(fields).length === 0 ? Promise.resolve() : edit.update(item.id, fields);
  };
  /** Moves an item one place up or down among the items its list shows now. */
  const move = (item: TodoItem, inList: readonly TodoItem[], step: -1 | 1): void => {
    const at = inList.indexOf(item);
    const neighbour = inList[at + step];
    if (neighbour === undefined) return;
    // Up: before the one above. Down: before the one after the one below, or last.
    const before = step === -1 ? neighbour.id : (inList[at + 2]?.id ?? null);
    attempt(edit.move(item.id, before), "move the item");
  };

  return (
    <div className="flex flex-col gap-3">
      <form aria-label="Add a to-do" onSubmit={add} className="flex flex-wrap gap-2">
        <Input
          aria-label="New to-do"
          placeholder="Add a to-do"
          value={title}
          maxLength={TODO_TITLE_MAX}
          onChange={(event) => setTitle(event.target.value)}
          className="min-w-48 flex-[3] max-sm:h-11"
        />
        <Input
          aria-label="List"
          value={list}
          list={`${id}-lists`}
          maxLength={TODO_LIST_NAME_MAX}
          onChange={(event) => setList(event.target.value)}
          className="w-36 min-w-28 flex-1 max-sm:h-11"
        />
        <datalist id={`${id}-lists`}>
          {lists.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <Button type="submit" className="max-sm:h-11" disabled={title.trim() === ""}>
          Add
        </Button>
      </form>
      {adding.map((todo) => (
        <div key={todo.key} className="flex items-center gap-2 text-sm">
          <span className={`min-w-0 flex-1 ${todo.problem === null ? "text-t3" : "text-bad-ink"}`}>
            {todo.title}: {todo.problem ?? "adding…"}
          </span>
          {todo.problem !== null && (
            <>
              <Button type="button" size="sm" variant="outline" onClick={() => again(todo)}>
                Add again
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => drop(todo)}>
                Drop
              </Button>
            </>
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          aria-label="Show"
          size="sm"
          spacing={0.5}
          className="rounded-lg border border-l2 p-0.5"
          value={[show]}
          onValueChange={(next: string[]) => {
            if (next[0] !== undefined) setShow(next[0] as Show);
          }}
        >
          {SHOWS.map((each) => (
            <ToggleGroupItem
              key={each.id}
              value={each.id}
              className="h-6 px-2 text-xs text-t3 aria-pressed:bg-l2 aria-pressed:text-t1 max-sm:h-11 tablet:h-11"
            >
              {each.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Input
          type="search"
          aria-label="Search the list"
          placeholder="Search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="h-7 w-40 flex-1 text-xs max-sm:h-11"
        />
        <span className="text-xs text-t3">{openCount} to do</span>
      </div>
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
      {failed !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {failed}
        </p>
      )}
      {board !== null && shown.length === 0 && (
        <p className="text-sm text-t3">
          {needle !== ""
            ? `No items match “${search.trim()}”.`
            : show === "done"
              ? "No completed items yet."
              : "No open items. Add one above. Your chats can also add items."}
        </p>
      )}
      {listsOf(lists, shown).map((name) => {
        const inList = shown.filter((item) => item.list === name);
        if (inList.length === 0) return null;
        return (
          <section key={name} aria-label={name} className="flex flex-col">
            <h4 className="text-xs font-medium text-t3">{name}</h4>
            <ul aria-label={`Items in ${name}`} className="flex flex-col">
              {inList.map((item, index) => (
                <TodoRow
                  key={item.id}
                  item={item}
                  first={index === 0}
                  last={index === inList.length - 1}
                  edited={editing?.id === item.id ? editing : null}
                  gone={!items.some(({ id }) => id === item.id)}
                  lists={lists}
                  onChange={(fields) => attempt(edit.update(item.id, fields), "change the item")}
                  onSave={(fields) => save(item, fields)}
                  onMove={(step) => move(item, inList, step)}
                  onRemove={() => attempt(edit.remove(item.id), "remove the item")}
                  onEdit={(open) =>
                    // Closed once it is saved: another one's editor may be open by then, with what is being written in it.
                    setEditing((now) => (open ? item : now?.id === item.id ? null : now))
                  }
                  {...(onOpenChat === undefined ? {} : { onOpenChat })}
                />
              ))}
            </ul>
          </section>
        );
      })}
      {newest !== undefined && (
        <div className="flex flex-col gap-1 border-t border-l2 pt-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-t3">
            <span className="min-w-0">
              {authorWords(newest.author)} {changeWords(newest)} “{newest.title}”{" "}
              {atMoment(newest.at)}
            </span>
            <Button
              variant="ghost"
              size="xs"
              className="max-sm:h-11"
              disabled={undoing}
              onClick={() => attempt(undo(newest.id), "undo the change")}
            >
              Undo
            </Button>
            <Button
              variant="ghost"
              size="xs"
              className="ml-auto max-sm:h-11"
              onClick={() =>
                attempt(
                  writeClipboard(listMarkdown(shown, lists)).then(() => setCopied(true)),
                  "copy the list",
                )
              }
            >
              {copied ? "Copied" : "Copy as Markdown"}
            </Button>
            <Button
              variant="ghost"
              size="xs"
              className="max-sm:h-11"
              aria-expanded={historyOpen}
              onClick={() => setHistoryOpen((open) => !open)}
            >
              {historyOpen ? "Hide changes" : "All changes"}
            </Button>
          </div>
          {historyOpen && (
            <ol aria-label="Changes, newest first" className="flex flex-col">
              {changes.slice(0, 50).map((change) => (
                <li
                  key={change.id}
                  className="flex items-center gap-2 border-b border-l2 py-1 text-xs text-t2 last:border-b-0"
                >
                  <span className="min-w-0 flex-1">
                    {authorWords(change.author)} {changeWords(change)} “{change.title}”
                  </span>
                  <span className="shrink-0 text-t3">{begun(moment(change.at))}</span>
                  <Button
                    variant="ghost"
                    size="xs"
                    className="max-sm:h-11"
                    aria-label={`Undo: ${authorWords(change.author)} ${changeWords(change)} “${change.title}”`}
                    disabled={undoing}
                    onClick={() => attempt(undo(change.id), "undo the change")}
                  >
                    Undo
                  </Button>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
      <SiyuanCopy client={client} revision={board?.revision ?? 0} />
    </div>
  );
}

const SIYUAN_HERE = "http://127.0.0.1:6806";

/**
 * The list's copy in SiYuan (D7): one block at the end of a page, rewritten after each change, its ticks read back. The
 * API token is sent to the server once and never shown again.
 */
function SiyuanCopy({
  client,
  revision,
}: {
  readonly client: AppClient;
  readonly revision: number;
}): ReactNode {
  const todos = client.port(TodosPort);
  const [mirror, setMirror] = useState<TodoMirror | null>(null);
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState(SIYUAN_HERE);
  const [token, setToken] = useState("");
  const [target, setTarget] = useState("");
  const known = useRef({ address: SIYUAN_HERE, target: "" });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  // Read at first, and a moment after each change, when the copy has been written.
  useEffect(() => {
    let active = true;
    const read = (): void => {
      todos.mirror({}).then(
        (state) => {
          if (!active) return;
          setMirror(state);
          // A field being written stays as it is: only what an earlier read put there gives way.
          const { address: oldAddress, target: oldTarget } = known.current;
          const { address = null, target = null } = state;
          if (address !== null) setAddress((now) => (now === oldAddress ? address : now));
          if (target !== null) setTarget((now) => (now === oldTarget ? target : now));
          known.current = { address: address ?? oldAddress, target: target ?? oldTarget };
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
  const save = (event: FormEvent): void => {
    event.preventDefault();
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
        (failure: unknown) => setProblem(problemWords(failure, LATER, "set up the copy")),
      )
      .finally(() => setSaving(false));
  };
  const turnOff = (): void => {
    setProblem(null);
    todos
      .setMirror({ off: true })
      .then(setMirror, (failure: unknown) =>
        setProblem(problemWords(failure, LATER, "turn off the copy")),
      );
  };
  return (
    <section aria-label="Copy in SiYuan" className="flex flex-col gap-2 border-t border-l2 pt-2">
      <div className="flex flex-wrap items-center gap-2 text-xs text-t3">
        <span className="min-w-0 flex-1">
          <span className="text-t2">Copy in SiYuan:</span> {copyWords(mirror)}
        </span>
        <Button
          variant="ghost"
          size="xs"
          className="max-sm:h-11"
          aria-expanded={open}
          onClick={() => setOpen((now) => !now)}
        >
          {open ? "Close" : mirror.target === null ? "Set up" : "Edit"}
        </Button>
      </div>
      {open && (
        <form
          aria-label="The copy in SiYuan"
          onSubmit={save}
          className="flex flex-col gap-2 rounded-md border border-l2 bg-l1 p-2 text-xs text-t3"
        >
          <p>
            The list is added to the end of a SiYuan page as one block and updated after each
            change. Items that you check there are also checked here. The API token is in SiYuan's
            Settings under About and stays on this server.
          </p>
          <label htmlFor={`${id}-address`}>SiYuan's address</label>
          <Input
            id={`${id}-address`}
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            className="max-sm:h-11"
          />
          <label htmlFor={`${id}-token`}>API token</label>
          <Input
            id={`${id}-token`}
            type="password"
            autoComplete="off"
            placeholder={mirror.tokenSaved ? "Saved. Enter a new token to change it" : ""}
            value={token}
            onChange={(event) => setToken(event.target.value)}
            className="max-sm:h-11"
          />
          <label htmlFor={`${id}-target`}>Page ID (the block ID from Copy ID)</label>
          <Input
            id={`${id}-target`}
            placeholder="20240101120000-abcdefg"
            value={target}
            onChange={(event) => setTarget(event.target.value)}
            className="max-sm:h-11"
          />
          {problem !== null && (
            <p role="alert" className="text-bad-ink">
              {problem}
            </p>
          )}
          <div className="flex gap-2">
            <Button
              type="submit"
              size="sm"
              className="max-sm:h-11"
              disabled={
                saving ||
                target.trim() === "" ||
                address.trim() === "" ||
                (!mirror.tokenSaved && token.trim() === "")
              }
            >
              {saving ? "Writing…" : "Save and copy"}
            </Button>
            {mirror.target !== null && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="max-sm:h-11"
                onClick={turnOff}
              >
                Turn off
              </Button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
