/**
 * omp's models as the server last told them, kept on the phone for each server: the model menu, the role pills, a
 * model's thinking levels (by `modelKey`) and the roles and models settings show them at once, and the server's answer
 * replaces them when it comes. Over a slow link that answer takes seconds, and the menu stood empty with a spinner
 * meanwhile.
 */
import type { ModelHub, RoleModel } from "@omp-app/contracts/chat-host";
import { File, Paths } from "expo-file-system";
import type { ChatModel } from "../../ui/src/chat/store";
import type { NativeChat } from "./chat";

export interface KeptMenu {
  readonly models: readonly ChatModel[];
  readonly recent: readonly string[];
}

interface KeptServer {
  /** When the server last answered for the roles or the menu (ms since the epoch): a chat reads them again after an hour. */
  readonly readAt?: number;
  readonly roles?: readonly RoleModel[];
  readonly menu?: KeptMenu;
  /** The menus of chats that another program than omp runs, by its name. */
  readonly menus?: Readonly<Record<string, KeptMenu>>;
  readonly hub?: ModelHub;
  /** By model (`provider/id`, another program's after its name), and under `LAST` the levels read last, whatever the model. */
  readonly levels?: Readonly<Record<string, readonly string[]>>;
  /** The box's model line as each chat last showed it whole (by thread id, `keyOfNew` for a new chat), oldest first. */
  readonly chips?: Readonly<Record<string, string>>;
}

/** The most chats whose model line is kept: the oldest goes first. */
const CHIPS_KEPT = 300;
/** A new chat's line, by the program it is to run on. */
const keyOfNew = (harness?: string): string => (harness === undefined ? "*new" : `*new:${harness}`);

const file = () => new File(Paths.document, "model-cache.json");
const LAST = "*";
const keyOfLevels = (model: string, harness?: string): string =>
  harness === undefined ? model : `${harness}:${model}`;
let kept: Record<string, KeptServer> | null = null;
/** Hears each hub kept: the list of roles stands under the page of one, which changes it. */
const onHubs = new Set<() => void>();
export const followHubs = (changed: () => void): (() => void) => {
  onHubs.add(changed);
  return () => onHubs.delete(changed);
};

function all(): Record<string, KeptServer> {
  if (kept !== null) return kept;
  try {
    const on = file();
    kept = on.exists ? (JSON.parse(on.textSync()) as Record<string, KeptServer>) : {};
  } catch {
    kept = {};
  }
  return kept;
}

/** What is as it was is written again only for its time, and that this seldom. */
const TIME_EVERY_MS = 10 * 60 * 1000;

/**
 * Every opening of the model menu brings an answer, mostly the one kept: writing it holds up the frame it comes in, as
 * all that is kept of every server is one text.
 */
function keep(server: string, change: Omit<KeptServer, "readAt">, read: boolean): void {
  const now = all();
  const was = now[server] ?? {};
  const parts = Object.keys(change) as (keyof typeof change)[];
  const same = parts.every((part) => JSON.stringify(was[part]) === JSON.stringify(change[part]));
  if (same && (!read || Date.now() - (was.readAt ?? 0) < TIME_EVERY_MS)) return;
  now[server] = { ...was, ...(same ? {} : change), ...(read ? { readAt: Date.now() } : {}) };
  try {
    file().write(JSON.stringify(now));
  } catch {
    // Kept for this launch only: the next one waits for the server, as before.
  }
}

/** What the phone keeps of one server's models (`server`: its address). */
export function modelCache(server: string) {
  return {
    roles: (): readonly RoleModel[] | null => all()[server]?.roles ?? null,
    keepRoles: (roles: readonly RoleModel[]): void => keep(server, { roles }, true),
    /** omp's menu, or that of the chats `harness` runs. */
    menu: (harness?: string): KeptMenu | null =>
      (harness === undefined ? all()[server]?.menu : all()[server]?.menus?.[harness]) ?? null,
    keepMenu: (menu: KeptMenu, harness?: string): void => {
      if (harness === undefined) keep(server, { menu }, true);
      else keep(server, { menus: { ...all()[server]?.menus, [harness]: menu } }, false);
    },
    hub: (): ModelHub | null => all()[server]?.hub ?? null,
    keepHub: (hub: ModelHub): void => {
      keep(server, { hub }, false);
      for (const changed of [...onHubs]) changed();
    },
    /**
     * The levels the server named last for `model`; for null (a new chat whose model is not known yet), those it named
     * last for any model. Another program than omp (`harness`) may know other levels of the same model: its are apart.
     */
    levels: (model: string | null, harness?: string): readonly string[] | null =>
      all()[server]?.levels?.[keyOfLevels(model ?? LAST, harness)] ?? null,
    keepLevels: (model: string, levels: readonly string[], harness?: string): void => {
      const [own, last] = [keyOfLevels(model, harness), keyOfLevels(LAST, harness)];
      keep(server, { levels: { ...all()[server]?.levels, [own]: levels, [last]: levels } }, false);
    },
    /**
     * The model line `thread` last showed whole, for its box's first frame; for a chat begun here (`isNew`) that showed
     * none yet, the one the last new chat on the program `harness` began with.
     */
    chip: (thread: string | null, isNew: boolean, harness?: string): string | null => {
      const chips = all()[server]?.chips;
      const own = thread === null ? null : chips?.[thread];
      return own ?? (isNew ? chips?.[keyOfNew(harness)] : null) ?? null;
    },
    keepChip: (thread: string | null, line: string, harness?: string): void => {
      const key = thread ?? keyOfNew(harness);
      const { [key]: _old, ...others } = all()[server]?.chips ?? {};
      const names = Object.keys(others);
      const kept = Object.fromEntries(
        names.slice(Math.max(0, names.length - (CHIPS_KEPT - 1))).flatMap((name) => {
          const line = others[name];
          return line === undefined ? [] : [[name, line] as const];
        }),
      );
      keep(server, { chips: { ...kept, [key]: line } }, false);
    },
    /** Whether the server's roles and menu were read within `ms` (never read: false). */
    freshWithin: (ms: number): boolean => {
      const at = all()[server]?.readAt;
      return at !== undefined && Date.now() - at < ms;
    },
  };
}

/** How long the kept roles and menu count as current: an open chat older than this reads them again by itself. */
const FRESH_MS = 60 * 60 * 1000;

/**
 * Ties a chat to its server's kept models: the kept roles show in its store at once (the chip names its role, the menu
 * shows the pills) and every roles answer the store takes is kept. `warm`, once the chat is open, reads roles and menu
 * kept more than an hour ago again in the background, so the next menu opens on a current list.
 */
export function keepModelsOf(
  chat: NativeChat,
  server: string,
): { readonly warm: () => void; readonly stop: () => void } {
  const cache = modelCache(server);
  const roles = cache.roles();
  if (roles !== null && chat.can("roles") && chat.store.getSnapshot().roles.length === 0)
    chat.store.setRole(null, roles);
  let last = chat.store.getSnapshot().roles;
  const stop = chat.store.subscribe(() => {
    const now = chat.store.getSnapshot().roles;
    if (now === last) return;
    last = now;
    if (now.length > 0) cache.keepRoles(now);
  });
  let stopped = false;
  return {
    warm: () => {
      // What is kept so is omp's; another program's menu is read as it is opened.
      if (stopped || chat.harness !== undefined || cache.freshWithin(FRESH_MS)) return;
      chat.refreshRoles().catch(() => undefined);
      chat.modelMenu().then(
        (menu) => {
          if (!stopped) cache.keepMenu(menu);
        },
        () => undefined,
      );
    },
    stop: () => {
      stopped = true;
      stop();
    },
  };
}

/** Forgets what was read this launch: the server it is of was left (or a test's relaunch). */
export function forgetLoadedModelCache(): void {
  kept = null;
}
