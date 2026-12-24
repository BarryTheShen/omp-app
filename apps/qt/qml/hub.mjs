// The Models dialog's logic (omp's Alt+M), as the web app's `apps/ui/src/models/hub.ts`, which `tools/hub.test.ts` holds
// it to: the level an assignment keeps, a role's model in words, the models a role takes or a list holds, the kinds,
// the role groups and a context window in a few characters. ES2016, as QML runs it.

/**
 * The thinking level an assignment keeps, as omp's hub picks it: the role's own level when it has a model of its own,
 * else `inherit`; and `inherit` when the new model cannot apply it.
 */
export function assignLevel(role, model) {
  const kept =
    role.model !== null && !role.autoSelected && role.thinkingLevel !== null
      ? role.thinkingLevel
      : "inherit";
  return model.thinkingLevels.includes(kept) ? kept : "inherit";
}

/** omp's short name of a role, unless it says the name again ("VISION" of Vision). */
export function roleTag(role) {
  return role.tag !== null && role.tag.toLowerCase() !== role.name.toLowerCase() ? role.tag : null;
}

/** A role's model as omp's Roles view writes it: `provider/id`, `auto → provider/id`, or `—` when none fits. */
export function roleValueText(role) {
  if (role.model === null) return "—";
  const selector = role.model.provider + "/" + role.model.modelId;
  return role.autoSelected ? "auto → " + selector : selector;
}

/** Whether a model's name or `provider/id` holds every word of a search. */
function matches(model, query) {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  const text = (model.name + " " + model.provider + "/" + model.modelId).toLowerCase();
  return words.every((word) => text.includes(word));
}

/** The models a role takes, in the hub's order, matching every word of the search in their name or `provider/id`. */
export function modelsFor(hub, role, query) {
  return hub.models.filter((model) => model.roles.includes(role) && matches(model, query));
}

/** omp's kinds of model, in its tab order, with its labels. */
export const KIND_LABELS = {
  chat: "Chat",
  tiny: "Tiny",
  image: "Image",
  tts: "TTS",
  stt: "STT",
  search: "Search",
  judge: "Judge",
  embedding: "Embedding",
  rerank: "Rerank",
  video: "Video",
};

/**
 * A list's models in its order (the recent ones newest first), of one kind or every kind (`all`), matching the search.
 * `list` is `{kind: "recent"}`, `{kind: "all"}` or `{kind: "provider", id}`.
 */
export function modelsIn(hub, list, kind, query) {
  let listed;
  if (list.kind === "recent") {
    listed = [];
    for (const key of hub.recent || [])
      for (const model of hub.models)
        if (model.provider + "/" + model.modelId === key) listed.push(model);
  } else if (list.kind === "provider") {
    listed = hub.models.filter((model) => model.provider === list.id);
  } else {
    listed = hub.models;
  }
  return listed.filter((model) => (kind === "all" || model.kind === kind) && matches(model, query));
}

/** The kinds the models are of, in omp's tab order. */
export function kindsIn(models) {
  return Object.keys(KIND_LABELS).filter((kind) => models.some((model) => model.kind === kind));
}

/** The roles in the hub's two groups, as omp lists them: the chat roles, then the other kinds of model. */
export function roleGroups(hub) {
  return [
    { title: "Chat", roles: hub.roles.filter((role) => role.section === "chat") },
    { title: "Kinds", roles: hub.roles.filter((role) => role.section === "kind") },
  ].filter((group) => group.roles.length > 0);
}

/** A context window in a few characters: 200000 is "200k", 1048576 is "1M". */
export function windowText(tokens) {
  if (tokens === null || tokens === undefined || tokens <= 0) return "";
  if (tokens >= 1000000) return String(Number((tokens / 1000000).toFixed(1))) + "M";
  if (tokens >= 1000) return Math.round(tokens / 1000) + "k";
  return String(tokens);
}

/** omp's names for presets and roles: a letter, then letters, digits, `-` or `_`. */
export function ompName(name) {
  return /^[a-zA-Z][\w-]*$/.test(name);
}

/** The thinking levels a fallback selector can end with (`provider/id:low`). */
const SELECTOR_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "persistent",
  "inherit",
  "auto",
];

/** A fallback selector as words: its model's name, with its level where it names one; the selector itself otherwise. */
export function selectorName(selector, hub) {
  const key = (model) => model.provider + "/" + model.modelId;
  const exact = hub.models.find((model) => key(model) === selector);
  if (exact !== undefined) return exact.name;
  const cut = selector.lastIndexOf(":");
  const level = cut > 0 ? selector.slice(cut + 1) : "";
  if (!SELECTOR_LEVELS.includes(level)) return selector;
  const model = hub.models.find((each) => key(each) === selector.slice(0, cut));
  return model === undefined ? selector : model.name + " · " + level;
}

/** The models "Add a fallback…" offers a role: those it takes, less its own model and those in its chain. */
export function fallbackCandidates(hub, role) {
  const key = (model) => model.provider + "/" + model.modelId;
  return modelsFor(hub, role.role, "").filter(
    (model) =>
      !role.fallbacks.includes(key(model)) &&
      (role.model === null || key(model) !== key(role.model)),
  );
}

/** The chain with its entry at `index` moved one place earlier (-1) or later (1). */
export function moveFallback(chain, index, by) {
  const next = chain.slice();
  const taken = next.splice(index, 1);
  if (taken.length === 0) return next;
  next.splice(index + by, 0, taken[0]);
  return next;
}

/** A token count as omp's hub writes one (`Intl`'s compact notation, which QML's engine lacks): 340K, 1.05M. */
export function tokenText(tokens) {
  const units = ["", "K", "M", "B", "T"];
  let unit = 0;
  while (unit < units.length - 1 && Math.abs(tokens) >= 1000 ** (unit + 1)) unit += 1;
  let shown = Math.round((tokens / 1000 ** unit) * 100) / 100;
  // 999,999 rounds to 1000K, which is 1M.
  if (Math.abs(shown) >= 1000 && unit < units.length - 1) {
    unit += 1;
    shown = Math.round((tokens / 1000 ** unit) * 100) / 100;
  }
  return String(shown) + units[unit];
}

/** omp's note beside its compaction field when it has nothing else to say: what the field reads. */
export const COMPACTION_HINT = "400k base · f400k fixed · 80% · empty resets";

/** Where a model compacts its chats now, and what decides it. */
export function compactionWords(model, point) {
  const where =
    point.tokens !== null
      ? "Compacts at " + tokenText(point.tokens) + (point.basis === null ? "" : " · " + point.basis)
      : model.contextWindow === null
        ? "Its window is unknown, so omp does not compact it by itself"
        : "Auto-compaction is off";
  const by =
    point.source === model.provider + "/" + model.modelId
      ? "its own limit"
      : point.source === "global"
        ? "omp's compaction setting"
        : point.source === "default"
          ? "omp's default"
          : "the limit for " + point.source;
  return where + " (" + by + ")";
}
