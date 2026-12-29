import { sep } from "node:path";
import type { FolderPath, ModelChoice, SessionFilePath, ThreadId } from "@omp-app/contracts";

/** A chat about to start. */
export interface ChatStart {
  /** The chat's id; one the server made up (`provisional-…`) while the chat is new. */
  readonly threadId: ThreadId;
  readonly folder: FolderPath;
  /** What it goes on with: its file, or the folder's newest chat, which its program finds itself. Left out: a new chat. */
  readonly goesOn?: SessionFilePath | "newest" | undefined;
  /** The model a person picked for it. */
  readonly model?: ModelChoice | undefined;
  /** Whose program runs it (`Harness.id`). Left out, here and wherever a harness is named: omp's. */
  readonly harness?: string | undefined;
}

/** What starts the program of one chat. */
export interface ChatProgram {
  /** The program, and what makes it a chat's. */
  readonly command: readonly string[];
  /** What it is told of this chat, after that. */
  readonly args: readonly string[];
  /** Its environment beside the server's own; `undefined`: without that one of the server's. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The chat's file it loads, by whose size it is given memory; null for a new chat. */
  readonly file: string | null;
}

/**
 * What a harness is to the server: the program whose agent runs a chat, and what of it only its own code can say. What a
 * chat's program and the server say to each other is the app's protocol, the same for every harness.
 */
export interface Harness {
  readonly id: string;
  /** As shown where the program itself is meant. */
  readonly name: string;
  /** Where its chats' files lie, laid out inside as omp's folder is. */
  readonly root: string;
  /** What this server's own program for it is and answers: whether a running one is older (`restartsWhenSettled`). */
  readonly program: {
    readonly version: string;
    readonly methods: readonly string[];
    readonly features: readonly string[];
  };
  start(chat: ChatStart): Promise<ChatProgram>;
  /** Why it cannot run chats here, in words for the person; null: it can. */
  problem(): Promise<string | null>;
  /**
   * Whether the chat is open somewhere outside this app (omp: in its terminal app). By default a quick look by the chat's
   * id, as the list and an open take; `thorough`: with the computer's processes too, before something is written.
   * `ownPid`: this server's own program for the chat, which does not count.
   */
  heldElsewhere(
    chat: { readonly id: ThreadId; readonly file: SessionFilePath },
    how?: { readonly thorough?: boolean; readonly ownPid?: number | undefined },
  ): Promise<"no" | "yes" | "unknown">;
  /** Where such a chat is and what to do, in words for the person. Left out: in a terminal, where it is to be closed. */
  readonly heldWords?: string;
  /** When somebody last signed in to a provider here, in epoch ms; null while nobody is. */
  signedInAt(provider: string): Promise<number | null>;
  /**
   * What prints how full the limits of the accounts are that its chats spend, as `omp usage --json` does; null while nobody
   * is signed in. Left out: they are not known, and what goes by them is refused for its chats.
   */
  limits?(): Promise<Pick<ChatProgram, "command" | "env"> | null>;
  /**
   * When what a new chat in the folder starts from was last changed (settings, models, sign-ins, what the folder brings):
   * asked before a chat is given out that was kept ready since. Left out: its new chats are not kept ready.
   */
  setUpAt?(folder: FolderPath): Promise<number>;
}

/** The variables by which omp is told things: other programs read some by the same name. */
const OMPS_VARIABLE = /^(?:PI_|OMP_(?!APP_))/;

/** The harnesses a server runs chats with: omp, and any others. */
export class Harnesses {
  readonly omp: Harness;
  readonly others: readonly Harness[];
  readonly #ompsOwn: ReadonlySet<string>;
  readonly #told: () => ChatProgram["env"];

  /**
   * `ompsOwn`: what omp's own files put into the server's environment (a provider's key kept for omp), by name. `told`:
   * what the program of every chat is told as it starts, whatever its harness.
   */
  constructor(
    omp: Harness,
    others: readonly Harness[] = [],
    ompsOwn: readonly string[] = [],
    told: () => ChatProgram["env"] = () => ({}),
  ) {
    this.omp = omp;
    this.others = others;
    this.#ompsOwn = new Set(ompsOwn);
    this.#told = told;
  }

  /** The harness a chat names; undefined for one this server does not have. */
  named(id: string | undefined): Harness | undefined {
    return id === undefined ? this.omp : this.others.find((harness) => harness.id === id);
  }

  /** An id an app sent, as a chat names it: undefined for omp's, named or left out. */
  asked(id: string | undefined): string | undefined {
    return id === this.omp.id ? undefined : id;
  }

  /**
   * What starts a chat, as its harness says. What the server's own environment tells omp, and what omp's files put into it,
   * reaches omp's programs alone.
   */
  async start(chat: ChatStart): Promise<ChatProgram> {
    const harness = this.named(chat.harness);
    if (harness === undefined) throw new Error(`this server has no "${chat.harness}"`);
    const program = await harness.start(chat);
    const env = { ...this.#told(), ...program.env };
    return { ...program, env: harness === this.omp ? env : { ...this.#withoutOmps(), ...env } };
  }

  /** What prints the limits of each harness but omp that can say them, by its id. */
  limits(): Map<
    string,
    { readonly name: string; readonly program: NonNullable<Harness["limits"]> }
  > {
    return new Map(
      this.others.flatMap((harness) => {
        if (harness.limits === undefined) return [];
        const program = async () => {
          const asked = (await harness.limits?.()) ?? null;
          return asked && { ...asked, env: { ...this.#withoutOmps(), ...asked.env } };
        };
        return [[harness.id, { name: harness.name, program }]];
      }),
    );
  }

  /** What of the server's environment is omp's alone, taken out. */
  #withoutOmps(): ChatProgram["env"] {
    const omps = Object.keys(Bun.env).filter(
      (name) => OMPS_VARIABLE.test(name) || this.#ompsOwn.has(name),
    );
    return Object.fromEntries(omps.map((name) => [name, undefined]));
  }

  /** Whose chat a file is, by where it lies. */
  of(file: string): Harness {
    return this.others.find(({ root }) => file.startsWith(root + sep)) ?? this.omp;
  }

  /** The harness a call to the server is about, as a chat names it: by the call's own word, its chat or its file. */
  asksOf(args: unknown, fileOf: (threadId: ThreadId) => string | undefined): string | undefined {
    const { harness, threadId, sessionFile } = (args ?? {}) as {
      readonly harness?: string;
      readonly threadId?: ThreadId;
      readonly sessionFile?: string;
    };
    if (typeof harness === "string") return this.asked(harness);
    const file = sessionFile ?? (threadId === undefined ? undefined : fileOf(threadId));
    return file === undefined ? undefined : this.idOf(file);
  }

  /** The same as a chat names it: undefined for omp's. */
  idOf(file: string): string | undefined {
    const harness = this.of(file);
    return harness === this.omp ? undefined : harness.id;
  }
}
