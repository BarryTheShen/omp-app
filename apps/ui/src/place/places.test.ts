import type {
  AgentId,
  FolderPath,
  SessionFilePath,
  ThreadId,
  WorkspaceRelativePath,
} from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import {
  arrive,
  became,
  cameBack,
  canGo,
  chatUnder,
  forget,
  freshIn,
  fromWorkspaces,
  further,
  go,
  keptPlaces,
  lost,
  NEW_CHAT,
  now,
  type Place,
  type Places,
  placesAt,
  readPlaces,
  runOn,
  STEPS,
  sent,
  takeLeft,
} from "./places";

const FOLDER = "/work" as FolderPath;
const OTHER = "/other" as FolderPath;
const DASHBOARD: Place = { kind: "dashboard" };
const chat = (id: string, file: string | null = null, folder = FOLDER) =>
  ({
    kind: "chat",
    id: id as ThreadId,
    file: file as SessionFilePath | null,
    folder,
  }) as const satisfies Place;
const agent = (id: string): Place => ({ kind: "agent", id: id as AgentId });

const begun = (): Places => placesAt(NEW_CHAT, { key: "box-1", folder: FOLDER });
const through = (places: readonly Place[], from = begun()): Places =>
  places.reduce((state, place) => go(state, { place }), from);

const said = (place: Place): string =>
  place.kind === "chat" || place.kind === "agent"
    ? `${place.kind} ${place.id}`
    : place.kind === "new" && place.sent !== undefined
      ? `sent ${place.sent.key}`
      : place.kind;

/** Goes `by` entries as the browser does, further where the rules say so; the same state when it ends where it was. */
function step(places: Places, by: number, phone = false): Places {
  let entry = places.steps.find(({ n }) => n === now(places).n + by);
  for (let at = 0; entry !== undefined && at < 3; at += 1) {
    const more = further(places, entry, phone);
    if (more === 0) return arrive(places, entry);
    const n = entry.n + more;
    entry = places.steps.find((each) => each.n === n);
  }
  return places;
}

/** Everything the way back shows, the nearest first. */
function wayBack(places: Places, phone = false): string[] {
  const way: string[] = [];
  let at = places;
  while (canGo(at, -1, phone)) {
    at = step(at, -1, phone);
    way.push(said(now(at).place));
  }
  return way;
}

const helper = (id: string, of: Extract<Place, { kind: "chat" }>): Place => ({
  kind: "helper",
  id,
  file: null,
  chat: of,
});

describe("places", () => {
  test("a chat's helper lies over its chat, which is the side panel's, and goes with it when it is deleted", () => {
    const all = through([chat("a"), chat("b"), helper("Reader", chat("b", "/b.jsonl"))]);
    expect(chatUnder(all)).toEqual(chat("b", "/b.jsonl"));
    // The same name in another chat is another helper.
    expect(wayBack(go(all, { place: helper("Reader", chat("a")) }))[0]).toBe("helper");
    const after = forget(all, { kind: "chat", id: "b" as ThreadId });
    expect(now(after).place).toEqual(NEW_CHAT);
    expect(wayBack(after)).toEqual(["chat a", "new"]);
  });

  test("a helper's place is there again after a reload", () => {
    const place = helper("Reader.Scan", chat("a", "/a.jsonl"));
    const all = through([chat("a"), place]);
    expect(readPlaces(keptPlaces(all))).toEqual(all);
    // A version from before helpers reads its chat, and the new chat's box with it.
    expect(JSON.parse(keptPlaces(all))).toMatchObject({
      steps: [{}, { place: chat("a") }, { place: chat("a", "/a.jsonl") }],
      fresh: all.fresh,
    });
  });

  test("back and forward go through the places, and a new way ends the forward one", () => {
    const all = through([chat("a"), chat("b"), DASHBOARD, agent("nightly")]);
    expect(wayBack(all)).toEqual(["dashboard", "chat b", "chat a", "new"]);
    const back = step(step(step(all, -1), -1), -1);
    expect(said(now(back).place)).toBe("chat a");
    expect(said(now(step(back, 1)).place)).toBe("chat b");
    // Several entries at once, as from the list of a held Back button.
    expect(said(now(step(all, -3)).place)).toBe("chat a");
    const on = go(back, { place: chat("c") });
    expect(canGo(on, 1, false)).toBe(false);
    expect(wayBack(on)).toEqual(["chat a", "new"]);
    expect(canGo(begun(), -1, false)).toBe(false);
  });

  test("the place it is at is no step, and learns its file", () => {
    const at = through([chat("a")]);
    const known = go(at, { place: chat("a", "/s/a.jsonl") });
    expect(known.steps).toHaveLength(2);
    expect(now(known).place).toEqual(chat("a", "/s/a.jsonl"));
    expect(now(go(known, { place: chat("a") })).place).toEqual(chat("a", "/s/a.jsonl"));
  });

  test("a file over a place is a step of its own", () => {
    const file = { folder: FOLDER, path: "src/a.ts" as WorkspaceRelativePath };
    const over = go(through([chat("a")]), { place: chat("a"), file });
    expect(now(over).file).toEqual(file);
    const back = step(over, -1);
    expect([said(now(back).place), now(back).file]).toEqual(["chat a", undefined]);
    expect(now(step(back, 1)).file).toEqual(file);
  });

  test("a phone goes back to its list, which a wide window passes over", () => {
    const listed = go(through([chat("a")]), { place: chat("a"), list: true });
    const open = go(listed, { place: chat("b") });
    const back = step(open, -1, true);
    expect([said(now(back).place), now(back).list]).toEqual(["chat a", true]);
    expect(now(step(back, -1, true)).list).toBeUndefined();
    expect(wayBack(open, false)).toEqual(["chat a", "new"]);
  });

  test(`${STEPS} steps are kept, and an older entry of the browser's brings its own place`, () => {
    const many = through(Array.from({ length: 70 }, (_, at) => chat(`${at}`)));
    const way = wayBack(many);
    expect([way.length, way.at(-1)]).toEqual([STEPS, "chat 19"]);
    const older = { n: 3, place: chat("2") };
    expect(further(many, older, false)).toBe(0);
    expect(now(arrive(many, older))).toEqual(older);
  });

  test("a deleted chat is passed over, and one in front gives way to the new chat", () => {
    const all = through([chat("a"), chat("gone"), chat("a"), chat("b"), chat("gone")]);
    const after = forget(all, chat("gone"));
    expect(now(after).place).toEqual(NEW_CHAT);
    // Both steps to chat a are there: from the later one the way goes on to what is not chat a.
    expect(wayBack(after)).toEqual(["chat b", "chat a", "new"]);
    // Nothing beyond it: the browser comes back to where it was.
    const only = forget(through([chat("a")], through([chat("gone")])), chat("gone"));
    const first = { ...only, steps: only.steps.slice(1), at: only.at - 1 };
    expect(canGo(first, -1, false)).toBe(false);
    expect(further(first, first.steps[0] as never, false)).toBe(1);
    // An entry no longer kept here, to a deleted chat: on to the nearest step kept beyond it, of which there is none.
    expect(further(after, { n: -4, place: chat("gone") }, false)).toBe(now(after).n + 4);
  });

  test("a deleted agent is passed over; a chat only stopped is there again once it was opened", () => {
    const all = through([agent("nightly"), chat("a"), chat("b")]);
    expect(wayBack(forget(all, { kind: "agent", id: "nightly" as AgentId }))).toEqual([
      "chat a",
      "new",
    ]);
    const stopped = forget(all, chat("a"));
    expect(wayBack(stopped)).toEqual(["agent nightly", "new"]);
    expect(wayBack(through([chat("a"), chat("b")], stopped))).toEqual([
      "chat a",
      "chat b",
      "chat a",
      "agent nightly",
      "new",
    ]);
  });

  test("under the dashboard and an agent's page lies the chat gone to last", () => {
    expect(chatUnder(through([chat("a"), DASHBOARD, agent("nightly")]))).toEqual(chat("a"));
    expect(chatUnder(through([chat("a"), chat("gone"), DASHBOARD]))).toEqual(chat("gone"));
    expect(chatUnder(forget(through([chat("a"), chat("gone"), DASHBOARD]), chat("gone")))).toEqual(
      chat("a"),
    );
    expect(chatUnder(placesAt(DASHBOARD, begun().fresh))).toBeNull();
  });

  test("a new chat left before it had an id is that chat once it has", () => {
    const left = go(sent(through([chat("a"), NEW_CHAT]), "box-1"), { place: chat("b") });
    expect(wayBack(left)).toEqual(["sent box-1", "chat a", "new"]);
    // New chat begins the next one meanwhile.
    expect(left.fresh.key).not.toBe("box-1");
    const known = became(left, "box-1", chat("made", "/s/made.jsonl"));
    expect(wayBack(known)).toEqual(["chat made", "chat a", "new"]);
    expect(now(step(known, -1)).place).toEqual(chat("made", "/s/made.jsonl"));
  });

  test("of the steps to the new chat only the last one shown becomes the chat", () => {
    const all = through([chat("a"), NEW_CHAT, DASHBOARD]);
    const known = became(all, "box-1", chat("b"));
    expect(now(known).place).toEqual(DASHBOARD);
    expect(wayBack(known)).toEqual(["chat b", "chat a", "new"]);
    // Told again once it is known: nothing changes.
    expect(became(known, "box-1", chat("b"))).toBe(known);
  });

  test("a chat whose omp ended before its first message is under the id of the one that took it", () => {
    const left = go(became(begun(), "box-1", chat("ended")), { place: chat("b") });
    const known = became(left, "box-1", chat("made"), "ended" as ThreadId);
    expect(wayBack(known)).toEqual(["chat made"]);
    expect(known.fresh).toBe(left.fresh);
  });

  test("a new chat whose first message never went is the new chat again", () => {
    const left = go(sent(begun(), "box-1"), { place: chat("a") });
    expect(wayBack(lost(left, "box-1"))).toEqual(["new"]);
    expect(lost(left, "box-7")).toBe(left);
  });

  test("the words of a first message that came back are found by New chat, whose box is another", () => {
    // The page was loaded again while they stood in the box.
    expect(lost(sent(begun(), "box-1"), "box-1").left).toEqual(["box-1"]);
    // Gone back from it, and on to another chat: no step leads to it any more.
    const back = step(sent(go(through([chat("a")]), { place: NEW_CHAT }), "box-1"), -1);
    expect(back.left).toEqual([]);
    const on = go(back, { place: chat("b") });
    expect(on.left).toEqual(["box-1"]);
    expect(takeLeft(on, "box-1").fresh.key).toBe("box-1");
    // It was only slow to go: its box is that chat's then, and never New chat's, however soon the next message goes.
    const next = sent(on, on.fresh.key);
    expect(next.fresh.key).not.toBe("box-1");
    expect(became(next, "box-1", chat("made")).left).toEqual([]);
  });

  test("a chat whose first message came back is the new chat again, and what New chat held by then comes after it", () => {
    const all = became(through([chat("a"), NEW_CHAT]), "box-1", chat("made"));
    const next = all.fresh.key;
    const back = cameBack(all, "box-1", "made" as ThreadId);
    expect(now(back).place).toEqual(NEW_CHAT);
    expect([back.fresh.key, ...back.left]).toEqual(["box-1", next]);
    expect(cameBack(back, "box-1", "made" as ThreadId)).toBe(back);
    // With another chat shown by then, New chat finds the words once its own box is empty.
    const away = cameBack(go(all, { place: chat("b") }), "box-1", "made" as ThreadId);
    expect(now(away).place).toEqual(chat("b"));
    expect([away.fresh.key, ...away.left]).toEqual([next, "box-1"]);
    expect(wayBack(away)).not.toContain("chat made");
  });

  test("the new chat begins in the folder chosen last, with what stands in its box", () => {
    const moved = freshIn(begun(), OTHER);
    expect(moved.fresh).toEqual({ key: "box-1", folder: OTHER });
    expect(freshIn(moved, OTHER)).toBe(moved);
  });

  test("the program chosen for a new chat stays its own over a reload, and the next one begins without", () => {
    const chosen = runOn(begun(), "box-1", "echo");
    expect(readPlaces(JSON.stringify(chosen))?.on).toEqual({ "box-1": "echo" });
    const next = sent(chosen, "box-1", "echo");
    expect(next.on?.[next.fresh.key]).toBeUndefined();
    // Its first message is still on the way, and came back after a reload: it goes on the same program.
    expect(takeLeft(lost(next, "box-1"), "box-1").on).toEqual({ "box-1": "echo" });
    // It is a chat of its own, which knows what it runs on.
    const made = became(next, "box-1", chat("made"));
    expect(made.on).toBeUndefined();
    // Until that message comes back: then it is a new chat again, on the program it was written for.
    const id = "made" as ThreadId;
    expect(cameBack(made, "box-1", id, "echo").on).toEqual({ "box-1": "echo" });
    const away = cameBack(go(made, { place: chat("b") }), "box-1", id, "echo");
    expect(takeLeft(away, "box-1").on).toEqual({ "box-1": "echo" });
    expect(runOn(chosen, "box-1", null).on).toBeUndefined();
  });

  test("it is there again after a reload", () => {
    const all = step(through([chat("a", "/s/a.jsonl"), chat("b"), agent("nightly")]), -1);
    const kept = forget({ ...sent(all, "box-1"), left: ["box-7"] }, chat("x"));
    expect(readPlaces(JSON.stringify(kept))).toEqual(kept);
    expect(readPlaces(null)).toBeNull();
    expect(readPlaces("{")).toBeNull();
    expect(readPlaces('{"steps":[],"at":0}')).toBeNull();
  });

  test("a kind of place a later version knew cuts the way there", () => {
    const kept = JSON.parse(JSON.stringify(through([chat("a"), chat("b"), chat("c")])));
    kept.steps[1].place = { kind: "board", id: "x" };
    const read = readPlaces(JSON.stringify(kept)) as Places;
    expect(said(now(read).place)).toBe("chat c");
    expect(wayBack(read)).toEqual(["chat b"]);
    kept.steps[3].place = { kind: "board", id: "x" };
    expect(readPlaces(JSON.stringify(kept))).toBeNull();
  });
});

const pane = (id: string, params: unknown, component = "chat") => [
  id,
  { id, contentComponent: component, params },
];
const saved = (pane: string, id: string, folder = FOLDER) => ({
  chat: `box-${pane}`,
  target: { kind: "existing", threadId: id, sessionFile: `/s/${id}.jsonl` },
  folder,
});
const unsent = (box: string, folder = FOLDER) => ({
  chat: box,
  target: { kind: "new", folder },
  folder,
});
const leaf = (group: string, views: readonly string[], active = views[0]) => ({
  type: "leaf",
  size: 1,
  data: { id: group, views, activeView: active },
});
const layout = (focused: string, root: unknown, panels: readonly unknown[][]) => ({
  grid: { root, orientation: "HORIZONTAL", width: 2, height: 1 },
  panels: Object.fromEntries(panels as [string, unknown][]),
  activeGroup: focused,
});
const row = (...data: unknown[]) => ({ type: "branch", size: 1, data });
const old = (active: string, ...tabs: unknown[]) => JSON.stringify({ tabs, active });

describe("what a version with workspaces kept", () => {
  test("the window in front is the place, the others are the way back, the last used the nearest", () => {
    const front = layout("g2", row(leaf("g1", ["p1"]), leaf("g2", ["p2"]), leaf("g3", ["side"])), [
      pane("p1", saved("p1", "left")),
      pane("p2", saved("p2", "right", OTHER)),
      pane("side", { panel: "files" }, "side"),
    ]);
    const only = (id: string) => layout("g", row(leaf("g", ["p"])), [pane("p", saved("p", id))]);
    const places = fromWorkspaces(
      old(
        "w2",
        { id: "w1", title: null, layout: only("late"), usedAt: 9 },
        { id: "w2", title: "Work", layout: front, usedAt: 5 },
        { id: "w3", title: null, layout: only("early"), usedAt: 7 },
        { id: "w4", title: null, layout: null },
      ),
      FOLDER,
    ) as Places;
    expect(now(places).place).toEqual(chat("right", "/s/right.jsonl", OTHER));
    expect(wayBack(places)).toEqual(["chat left", "chat late", "chat early"]);
    expect(places.steps.map(({ n }) => n)).toEqual([0, 1, 2, 3]);
  });

  test("new chats keep their boxes, the one in front first", () => {
    const two = layout("g2", row(leaf("g1", ["p1"]), leaf("g2", ["p2"])), [
      pane("p1", unsent("words-1")),
      pane("p2", unsent("words-2")),
    ]);
    const other = layout("g", row(leaf("g", ["p"])), [pane("p", unsent("words-3"))]);
    const places = fromWorkspaces(
      old("w1", { id: "w1", title: null, layout: two }, { id: "w2", title: null, layout: other }),
      FOLDER,
    ) as Places;
    expect(now(places).place).toEqual(NEW_CHAT);
    expect([places.fresh.key, places.left]).toEqual(["words-2", ["words-3", "words-1"]]);
    // The next one waits until New chat goes on with it, once the first message of the one before went.
    const next = takeLeft(sent(places, "words-2"), "words-3");
    expect([next.fresh.key, next.left]).toEqual(["words-3", ["words-1"]]);
    // One whose box turned out empty is left out.
    const later = takeLeft(places, "words-1");
    expect([later.fresh.key, later.left]).toEqual(["words-1", []]);
    expect(takeLeft(places, null).left).toEqual([]);
  });

  test("a new chat with words in it still begins in the folder it was begun in", () => {
    const one = layout("g", row(leaf("g", ["p"])), [pane("p", unsent("words-1", OTHER))]);
    const places = fromWorkspaces(old("w", { id: "w", title: null, layout: one }), FOLDER);
    expect(places?.fresh).toEqual({ key: "words-1", folder: OTHER });
  });

  test("of a file or the side panel in front the chat beside it; the dashboard and an agent's page", () => {
    const beside = (params: unknown, component: string) =>
      fromWorkspaces(
        old("w", {
          id: "w",
          title: null,
          layout: layout("g2", row(leaf("g1", ["p1"]), leaf("g2", ["p2"])), [
            pane("p1", saved("p1", "a")),
            pane("p2", params, component),
          ]),
        }),
        FOLDER,
      ) as Places;
    const file = beside({ kind: "file", folder: FOLDER, path: "a.md" }, "file");
    expect([said(now(file).place), file.left]).toEqual(["chat a", []]);
    expect(said(now(beside({ panel: "files" }, "side")).place)).toBe("chat a");
    const page = beside({ kind: "dashboard" }, "dashboard");
    expect([said(now(page).place), wayBack(page)]).toEqual(["dashboard", ["chat a"]]);
    expect(said(now(beside({ kind: "agent", id: "nightly" }, "agent")).place)).toBe(
      "agent nightly",
    );
  });

  test("a chat shown in two windows is one step, and what cannot be read is no place", () => {
    const only = (id: string) => layout("g", row(leaf("g", ["p"])), [pane("p", saved("p", id))]);
    const places = fromWorkspaces(
      old("w1", { id: "w1", title: null, layout: only("a") }, { id: "w2", layout: only("a") }),
      FOLDER,
    ) as Places;
    expect(places.steps).toHaveLength(1);
    expect(fromWorkspaces(null, FOLDER)).toBeNull();
    expect(fromWorkspaces("nonsense", FOLDER)).toBeNull();
    const blank = fromWorkspaces(old("w", { id: "w", title: null, layout: null }), FOLDER);
    expect(now(blank as Places).place).toEqual(NEW_CHAT);
    expect(blank?.fresh.folder).toBe(FOLDER);
  });
});
