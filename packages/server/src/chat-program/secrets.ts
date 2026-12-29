/**
 * The person's saved secrets in a chat of a harness that is not omp (omp's program: `chat-host/live-secrets.ts`). A model
 * never has a secret's value: it is sent a placeholder in its place, and may write that into a command, which runs with the
 * value. The values and their placeholders come from the server (`app.secrets`), which is asked again as soon as it has
 * answered and then answers with the next change.
 */
import { SECRET_PLACEHOLDER_PATTERN } from "@omp-app/contracts";
import type { SavedSecret, SavedSecrets } from "@omp-app/contracts/chat-host";
import type { HostRequests } from "./requests";

/** Why a call with the placeholder of a secret that is saved no longer does not run, for the agent. */
export const wasRemoved = (name: string): string =>
  `This uses the secret ${name}, which has been removed from the saved secrets, so it is not filled in. Ask for it to be saved again if it is still needed.`;

/** Why a call of a tool that is none of the `commands` does not run with a secret's placeholder. */
export const carriesPlaceholder = (
  commands: readonly string[],
  tool: string,
  name: string,
): string =>
  `Saved secrets are filled in only for commands (${commands.join(", ")}), and this ${tool} call holds the placeholder of ${name}. Put the value where it is needed with a command instead.`;

const AGAIN_MS = 5_000;

const PLACEHOLDERS = new RegExp(SECRET_PLACEHOLDER_PATTERN.source, "g");
/** Without the secret's name, which the person may have changed since a model wrote it. */
const codeOf = (placeholder: string): string => placeholder.replace(/^\$\$[A-Z0-9]+_/, "$$$$");

export class Secrets {
  /** Every secret the chat has seen, by its placeholder's code: a removed one stays hidden in what was said. */
  readonly #seen = new Map<string, SavedSecret>();
  /** The codes of those saved now. */
  #saved: ReadonlySet<string> = new Set();
  #hiding = false;
  /** Finds each value seen; null while there is none. */
  #values: RegExp | null = null;
  #placeholders: ReadonlyMap<string, string> = new Map();
  readonly #first = Promise.withResolvers<void>();

  /** Settles once the server has said what is saved, or that it says nothing. */
  readonly known: Promise<void> = this.#first.promise;

  /**
   * Hears of every change for as long as the chat runs. The server cannot always say it, as while the person's settings
   * have a mistake in them: it is asked again after `againMs`.
   */
  async follow(
    requests: HostRequests,
    log: (message: string) => void,
    againMs = AGAIN_MS,
  ): Promise<void> {
    for (let known: string | null = null; !requests.closed; ) {
      try {
        const now: SavedSecrets = await requests.send("app.secrets", { known }).answer;
        this.take(now);
        this.#first.resolve();
        known = now.version;
      } catch (error) {
        this.#first.resolve();
        if (requests.closed) return;
        log(`secrets: ${(error as Error).message}`);
        // The chat's end does not wait for it.
        await new Promise<void>((later) => setTimeout(later, againMs).unref());
      }
    }
  }

  take({ hiding, secrets }: Pick<SavedSecrets, "hiding" | "secrets">): void {
    this.#hiding = hiding;
    for (const secret of secrets) this.#seen.set(codeOf(secret.placeholder), secret);
    this.#saved = new Set(secrets.map(({ placeholder }) => codeOf(placeholder)));
    this.#placeholders = new Map(
      [...this.#seen.values()].map(({ value, placeholder }) => [value, placeholder]),
    );
    // The longest first: one may be a part of another.
    const values = [...this.#placeholders.keys()].sort((a, b) => b.length - a.length);
    this.#values =
      values.length === 0 ? null : new RegExp(values.map(RegExp.escape).join("|"), "g");
  }

  /** The value with a placeholder for each secret in its texts; the very same where there is none. */
  readonly hidden = <Value>(value: Value): Value => {
    const values = this.#values;
    if (values === null || !this.#hiding) return value;
    return mapped(value, (text) =>
      text.replace(values, (found) => this.#placeholders.get(found) ?? found),
    );
  };

  /** A command with the values in the place of their placeholders, as it is to run. */
  readonly filled = (command: string): string =>
    command.replace(PLACEHOLDERS, (placeholder) => {
      const code = codeOf(placeholder);
      return (this.#saved.has(code) ? this.#seen.get(code)?.value : undefined) ?? placeholder;
    });

  /** Why a call may not run, in words for the agent; null: it may. `commands`: the tools whose calls get the values. */
  readonly refusal = (tool: string, args: unknown, commands: readonly string[]): string | null => {
    if (!this.#hiding) return null;
    const carried = new Map<string, SavedSecret>();
    mapped(args, (text) => {
      for (const [placeholder] of text.matchAll(PLACEHOLDERS)) {
        const secret = this.#seen.get(codeOf(placeholder));
        if (secret !== undefined) carried.set(codeOf(placeholder), secret);
      }
      return text;
    });
    const nameOf = ({ name = "a saved secret" }: SavedSecret): string => name;
    for (const [code, secret] of carried)
      if (!this.#saved.has(code)) return wasRemoved(nameOf(secret));
    const [first] = carried.values();
    if (first === undefined || commands.includes(tool)) return null;
    return carriesPlaceholder(commands, tool, nameOf(first));
  };
}

/** A value of plain data with each text in it changed; what nothing changes in stays the very same. */
function mapped<Value>(value: Value, change: (text: string) => string): Value {
  if (typeof value === "string") return change(value) as Value;
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const items = value.map((item) => mapped(item, change));
    return items.every((item, at) => item === value[at]) ? value : (items as Value);
  }
  // A picture's letters say nothing, and are many.
  if ("type" in value && value.type === "image") return value;
  const fields = Object.entries(value);
  const changed = fields.map(([name, field]) => [name, mapped(field, change)] as const);
  return changed.every(([, field], at) => field === fields[at]?.[1])
    ? value
    : (Object.fromEntries(changed) as Value);
}
