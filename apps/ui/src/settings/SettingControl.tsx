import type { ConfigEntry, ConfigWriteValue, JsonValue } from "@omp-app/contracts";
import { ArrowDown, ArrowUp } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { isImeEnter } from "../keys/ime";
import type { SettingDef } from "./data";
import { allText, type Choice, choiceNow, choicesOf, choiceValue, onOff, segmented } from "./model";
import { revertOnEscape } from "./revertOnEscape";
import { TableControl } from "./TableControl";
import { rowsOf, tableOf } from "./tables";

/**
 * Saves a value, or `"unset"` takes the setting out of the file (omp's default again). Answers whether it is saved; the
 * row says why it is not.
 */
type Write = (value: ConfigWriteValue | "unset") => Promise<boolean>;

/**
 * What a field shows: what is typed in it, else the value in force. What was typed gives way to the value in force only
 * once it is saved: a write shows its value as the one in force at once and takes it back when the server refuses it,
 * and a field that followed lost a long list with it.
 */
function useDraft(inForce: string, write: Write) {
  const [typed, setTyped] = useState<string | null>(null);
  return {
    draft: typed ?? inForce,
    type: (text: string) => setTyped(text === inForce ? null : text),
    revert: () => setTyped(null),
    save: (text: string, value: ConfigWriteValue | "unset"): void =>
      void write(value).then((saved) => {
        if (saved) setTyped((now) => (now === text ? null : now));
      }),
  };
}

/** The control for one setting, by omp's type for it. `value` is the value in force. */
export function SettingControl({
  def,
  entry,
  value,
  disabled,
  write,
}: {
  readonly def: SettingDef;
  readonly entry: ConfigEntry | undefined;
  readonly value: unknown;
  readonly disabled: boolean;
  readonly write: Write;
}): ReactNode {
  if (def.secret) {
    return (
      <SecretControl
        def={def}
        isSet={entry?.secret === true && entry.isSet}
        disabled={disabled}
        write={write}
      />
    );
  }
  const props = { def, value, disabled, write };
  const table = tableOf(def.key);
  if (table !== undefined && rowsOf(table, value) !== null)
    return (
      <TableControl
        label={def.label}
        table={table}
        value={value}
        disabled={disabled}
        write={write}
      />
    );
  switch (def.type) {
    case "boolean":
      return (
        <Switch
          aria-label={def.label}
          checked={value === true}
          disabled={disabled}
          onCheckedChange={(checked) => void write({ secret: false, value: checked })}
        />
      );
    case "enum":
      return onOff(def) ? (
        <Switch
          aria-label={def.label}
          checked={value === "on"}
          disabled={disabled}
          onCheckedChange={(on) => void write({ secret: false, value: on ? "on" : "off" })}
        />
      ) : (
        <ChoiceControl {...props} />
      );
    case "number":
    case "string":
      return choicesOf(def).length > 0 ? (
        <ChoiceControl {...props} />
      ) : (
        <TextControl {...props} numeric={def.type === "number"} />
      );
    case "array":
      if (choicesOf(def).length > 0) return <MemberControl {...props} />;
      return allText(value) ? <LinesControl {...props} /> : <JsonControl {...props} />;
    default:
      return <JsonControl {...props} />;
  }
}

interface ControlProps {
  readonly def: SettingDef;
  readonly value: unknown;
  readonly disabled: boolean;
  readonly write: Write;
}

/** One of a few short choices as a segmented switch, more of them in a menu. */
function ChoiceControl({ def, value, disabled, write }: ControlProps): ReactNode {
  const choices = choicesOf(def);
  const current = choiceNow(def, value);
  const pick = (next: string): void => {
    if (next !== current) void write({ secret: false, value: choiceValue(def, next) });
  };
  if (segmented(choices)) {
    return (
      <ToggleGroup
        aria-label={def.label}
        size="sm"
        spacing={0.5}
        disabled={disabled}
        className="rounded-lg border border-l2 p-0.5"
        value={[current]}
        onValueChange={(next: string[]) => {
          if (next[0] !== undefined) pick(next[0]);
        }}
      >
        {choices.map((choice) => (
          <ToggleGroupItem
            key={choice.value}
            value={choice.value}
            className="h-6 px-2 text-xs text-t3 hover:text-t1 aria-pressed:bg-l2 aria-pressed:text-t1"
          >
            {choice.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    );
  }
  return (
    <Select
      items={choices}
      value={current === "" ? null : current}
      disabled={disabled}
      onValueChange={(next) => {
        if (typeof next === "string") pick(next);
      }}
    >
      <SelectTrigger
        aria-label={def.label}
        size="sm"
        className="min-w-36 justify-between dark:bg-transparent"
      >
        <SelectValue placeholder="Not set" />
      </SelectTrigger>
      <SelectContent>
        {choices.map((choice) => (
          <SelectItem key={choice.value} value={choice.value}>
            {choice.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Text or a number, saved on Enter or on leaving the field; empty takes omp's default again. */
function TextControl({
  def,
  value,
  disabled,
  write,
  numeric,
}: ControlProps & { readonly numeric: boolean }): ReactNode {
  const inForce = value === undefined || value === null ? "" : String(value);
  const { draft, type, revert, save } = useDraft(inForce, write);
  const [wrong, setWrong] = useState<string | null>(null);
  const commit = (): void => {
    if (draft === inForce) return;
    if (draft.trim() === "") {
      save(draft, "unset");
      return;
    }
    if (!numeric) {
      save(draft, { secret: false, value: draft });
      return;
    }
    const number = Number(draft.trim());
    if (!Number.isFinite(number)) {
      setWrong("Type a number.");
      return;
    }
    save(draft, { secret: false, value: number });
  };
  return (
    <div className={`flex flex-col gap-1 ${numeric ? "items-end" : "w-full @lg:w-64"}`}>
      <Input
        aria-label={def.label}
        value={draft}
        disabled={disabled}
        inputMode={numeric ? "decimal" : undefined}
        aria-invalid={wrong !== null}
        placeholder={def.default === undefined ? "Not set" : String(def.default)}
        // Over the sheet's own background: the input's tint left dark mode's placeholder too faint.
        className={`h-8 dark:bg-transparent ${numeric ? "w-28 text-right" : "w-full"}`}
        onChange={(event) => {
          type(event.target.value);
          setWrong(null);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (isImeEnter(event)) return;
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
            return;
          }
          revertOnEscape(event, draft !== inForce, () => {
            revert();
            setWrong(null);
          });
        }}
      />
      {wrong !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {wrong}
        </p>
      )}
    </div>
  );
}

/** A secret is never shown: it is set or not, replaced, or cleared by the row's Reset. */
function SecretControl({
  def,
  isSet,
  disabled,
  write,
}: {
  readonly def: SettingDef;
  readonly isSet: boolean;
  readonly disabled: boolean;
  readonly write: Write;
}): ReactNode {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const stop = (): void => {
    setEditing(false);
    setDraft("");
  };
  if (editing) {
    return (
      <form
        className="flex w-full items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (draft === "" || saving) return;
          setSaving(true);
          void write({ secret: true, action: "set", value: draft }).then((saved) => {
            setSaving(false);
            if (saved) stop();
          });
        }}
      >
        <Input
          type="password"
          autoComplete="off"
          aria-label={def.label}
          autoFocus
          value={draft}
          readOnly={saving}
          className="h-8 min-w-0 flex-1 dark:bg-transparent @lg:w-56 @lg:flex-none"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => revertOnEscape(event, true, stop)}
        />
        <Button type="submit" size="sm" disabled={draft === "" || saving}>
          {saving ? "Saving…" : "Save"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={stop}>
          Cancel
        </Button>
      </form>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs text-t3">{isSet ? "Set" : "Not set"}</span>
      <Button
        size="sm"
        variant="outline"
        disabled={disabled}
        aria-label={`${isSet ? "Replace" : "Set"} ${def.label}`}
        onClick={() => setEditing(true)}
      >
        {isSet ? "Replace" : "Set"}
      </Button>
    </div>
  );
}

const moved = (list: readonly string[], index: number, by: -1 | 1): string[] => {
  const next = [...list];
  const [item] = next.splice(index, 1);
  if (item !== undefined) next.splice(index + by, 0, item);
  return next;
};

/** More entries than this that are not chosen wait behind a button: fifty places for a picture filled a page. */
const REST_SHOWN = 12;

/** A list of known entries: each one on or off; where the order matters, the chosen ones come first and move. */
function MemberControl({ def, value, disabled, write }: ControlProps): ReactNode {
  const [all, setAll] = useState(false);
  const choices = choicesOf(def);
  const members = Array.isArray(value) ? value.map(String) : [];
  const set = (next: string[]): void => void write({ secret: false, value: next });
  const ordered = def.ordered === true;
  const rows: readonly Choice[] = ordered
    ? [
        ...members.map(
          (member) =>
            choices.find((choice) => choice.value === member) ?? { value: member, label: member },
        ),
        ...choices.filter((choice) => !members.includes(choice.value)),
      ]
    : choices;
  const rest = rows.length - members.length;
  const folded = ordered && !all && rest > REST_SHOWN;
  const list = (
    <ul aria-label={def.label} className="grid gap-1 sm:grid-cols-2">
      {(folded ? rows.slice(0, members.length) : rows).map((choice) => {
        const at = members.indexOf(choice.value);
        const on = at >= 0;
        return (
          <li key={choice.value} className="flex min-w-0 items-center gap-2 text-sm">
            <Checkbox
              aria-label={choice.label}
              checked={on}
              disabled={disabled}
              onCheckedChange={(checked) =>
                set(
                  checked
                    ? [...members, choice.value]
                    : members.filter((member) => member !== choice.value),
                )
              }
            />
            <span className={`min-w-0 truncate ${on ? "text-t1" : "text-t3"}`}>{choice.label}</span>
            {ordered && on && (
              <span className="ml-auto flex shrink-0">
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={`Move ${choice.label} up`}
                  disabled={disabled || at === 0}
                  onClick={() => set(moved(members, at, -1))}
                >
                  <ArrowUp />
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={`Move ${choice.label} down`}
                  disabled={disabled || at === members.length - 1}
                  onClick={() => set(moved(members, at, 1))}
                >
                  <ArrowDown />
                </Button>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
  if (!folded) return list;
  return (
    <div className="grid justify-items-start gap-2">
      <div className="w-full">{list}</div>
      <Button size="sm" variant="outline" onClick={() => setAll(true)}>
        {`Show ${rest} more`}
      </Button>
    </div>
  );
}

/** A list of free entries, one per line, saved on leaving the field. */
function LinesControl({ def, value, disabled, write }: ControlProps): ReactNode {
  const inForce = Array.isArray(value) ? value.map(String).join("\n") : "";
  const { draft, type, revert, save } = useDraft(inForce, write);
  return (
    <Textarea
      aria-label={def.label}
      value={draft}
      disabled={disabled}
      spellCheck={false}
      placeholder="One per line"
      rows={Math.min(8, Math.max(2, draft.split("\n").length))}
      className="font-mono text-xs dark:bg-transparent"
      onChange={(event) => type(event.target.value)}
      onBlur={() => {
        const lines = draft
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line !== "");
        if (lines.join("\n") !== inForce) save(draft, { secret: false, value: lines });
      }}
      onKeyDown={(event) => revertOnEscape(event, draft !== inForce, revert)}
    />
  );
}

/** A map, or a list omp edits as JSON, saved on leaving the field when it is the right kind of JSON. */
function JsonControl({ def, value, disabled, write }: ControlProps): ReactNode {
  const inForce = value === undefined || value === null ? "" : JSON.stringify(value, null, 2);
  const { draft, type, revert, save } = useDraft(inForce, write);
  const [wrong, setWrong] = useState<string | null>(null);
  const list = def.type === "array";
  const commit = (): void => {
    if (draft.trim() === inForce.trim()) return;
    if (draft.trim() === "") {
      save(draft, "unset");
      return;
    }
    let parsed: JsonValue;
    try {
      parsed = JSON.parse(draft) as JsonValue;
    } catch {
      setWrong("This is not valid JSON.");
      return;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed) !== list) {
      setWrong(
        list ? 'Type a JSON list, like ["a", "b"].' : 'Type a JSON object, like {"name": 1}.',
      );
      return;
    }
    save(draft, { secret: false, value: parsed });
  };
  return (
    <div className="flex flex-col gap-1">
      <Textarea
        aria-label={def.label}
        value={draft}
        disabled={disabled}
        spellCheck={false}
        aria-invalid={wrong !== null}
        placeholder={list ? "[]" : "{}"}
        rows={Math.min(10, Math.max(3, draft.split("\n").length))}
        className="font-mono text-xs dark:bg-transparent"
        onChange={(event) => {
          type(event.target.value);
          setWrong(null);
        }}
        onBlur={commit}
        onKeyDown={(event) =>
          revertOnEscape(event, draft !== inForce, () => {
            revert();
            setWrong(null);
          })
        }
      />
      {wrong !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {wrong}
        </p>
      )}
    </div>
  );
}
