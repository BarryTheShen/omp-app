// The Web search role's page logic (the Models dialog's Search engines), as the web app's
// `apps/ui/src/models/search.ts`, which `tools/search.test.ts` holds it to: where an engine stands with omp, its key in
// words, the groups and a test search's result. ES2016, as QML runs it.
import { OMP } from "./omp.mjs";

/**
 * Where an engine stands with omp: omp searches with it in its automatic order (`ready`), only when it is picked by name
 * (`picked`), it needs a key or a sign-in first (`key`), or omp lacks a setting it needs (`setup`).
 */
export function standingOf(engine) {
  if (engine.ready) return "ready";
  if (engine.whenPicked) return "picked";
  return engine.access === "none" ? "setup" : "key";
}

/** The engine list's groups, in order. */
export const STANDING_TITLES = {
  ready: "Ready",
  picked: "Only when picked",
  key: "Need a key or sign-in",
  setup: "Not set up",
};

/** A standing in words, beside its dot. */
export const DOT_WORDS = {
  ready: "ready",
  picked: "only when picked",
  key: "needs a key or sign-in",
  setup: "not set up",
};

const STANDINGS = ["ready", "picked", "key", "setup"];

/** Where an engine's key comes from, or what it lacks, in a few words for its row. */
export function keyWords(engine) {
  const key = engine.key;
  if (key !== undefined) {
    switch (key.from) {
      case "saved":
        return "Key saved";
      case "signed_in":
        return engine.keyProviderName === undefined
          ? "Signed in"
          : "Signed in to " + engine.keyProviderName;
      case "environment":
        return key.envVar === undefined
          ? "Key from the server's environment"
          : "Key from " + key.envVar;
      case "config":
        return "Key from " + OMP + "'s models.yml";
      case "runtime":
        return "Key from " + OMP + "'s --api-key";
    }
  }
  if (engine.access === "none") {
    if (engine.ready) return "No key needed";
    if (engine.whenPicked) return "No key needed; searches only when picked";
    return engine.id === "searxng"
      ? "Needs SearXNG's address in the settings"
      : "Not set up";
  }
  if (engine.ready) return "Works without a key";
  if (engine.whenPicked) return "No key: searches only when picked";
  return engine.access === "sign_in"
    ? "Needs a " +
        (engine.keyProviderName === undefined ? engine.name : engine.keyProviderName) +
        " sign-in"
    : "Needs a key";
}

/** What an engine that searches without a key does differently with one (Keenable, Perplexity). */
export function keylessNote(engine) {
  if (engine.access === "none" || engine.key !== undefined || engine.ready || !engine.whenPicked)
    return null;
  return (
    "Without a key, a search uses " +
    engine.name +
    " only when it is picked by name. With a key, it is also tried in the automatic order."
  );
}

/** Where a key that is not stored in omp comes from, and whether a key saved here takes its place (omp's order). */
export function otherKeyWords(engine) {
  const from = engine.key === undefined ? undefined : engine.key.from;
  if (from === "environment")
    return (
      "Its key comes from " +
      (engine.key.envVar === undefined ? "the server's environment" : engine.key.envVar) +
      ". A key saved here is used instead."
    );
  if (from === "config")
    return "Its key comes from " + OMP + "'s models.yml, which goes before a key saved here.";
  if (from === "runtime")
    return "Its key is the one " + OMP + " was started with (--api-key), which goes before a key saved here.";
  if (from === "signed_in") return "The sign-in goes before a key saved here.";
  return null;
}

/** Whether an engine's name or id holds every word of a search. */
function matches(engine, query) {
  const text = (engine.name + " " + engine.id).toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "")
    .every((word) => text.includes(word));
}

/** The engines matching a search, in omp's order within groups in standing order; empty groups are left out. */
export function engineGroups(engines, query) {
  const found = engines.filter((engine) => matches(engine, query));
  return STANDINGS.map((standing) => ({
    standing: standing,
    title: STANDING_TITLES[standing],
    engines: found.filter((engine) => standingOf(engine) === standing),
  })).filter((group) => group.engines.length > 0);
}

/** A test search's result in words: how many results and how long, or omp's words for what failed. */
export function testWords(result) {
  const seconds = (result.ms / 1000).toFixed(1) + " s";
  if (!result.ok) return "Search failed: " + result.message;
  return result.results === 1
    ? "Works: 1 result in " + seconds + "."
    : "Works: " + result.results + " results in " + seconds + ".";
}

/**
 * The chat models that search through their own provider (not an engine's `web/<id>` model), matching every word of a
 * search, for the role.
 */
export function searchingModels(hub, role, engines, query) {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  return hub.models.filter(
    (model) =>
      model.roles.includes(role) &&
      !engines.some((engine) => model.provider === "web" && model.modelId === engine.id) &&
      words.every((word) =>
        (model.name + " " + model.provider + "/" + model.modelId).toLowerCase().includes(word),
      ),
  );
}

/** The order with `selector` moved one place earlier (-1) or later (1) among the fallbacks an edit starts from. */
export function moveInOrder(base, selector, by) {
  const at = base.indexOf(selector);
  const to = at + by;
  if (at < 0 || to < 0 || to >= base.length) return null;
  const next = base.slice();
  next[at] = base[to];
  next[to] = base[at];
  return next;
}
