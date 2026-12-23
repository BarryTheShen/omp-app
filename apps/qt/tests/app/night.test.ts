import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, readdirSync } from "node:fs";
import { loadavg } from "node:os";
import { join } from "node:path";
import { type Desktop, inside, keep } from "./desktop";
import { megabytes, next } from "./doings";
import { HAS_OWN, type Own, openOwn } from "./own";
import { FAILED } from "./words";

/**
 * A long time of use: whatever a person does, in no order, for `OMP_TEST_NIGHT` minutes, on what they have after months
 * (`own.ts`). What only shows after hours: a window that slows down, memory that never comes back, a crash. What it does
 * and finds goes line by line into `night.jsonl` in OMP_TEST_OUT. The same `OMP_TEST_SEED` does the same things.
 */
const MINUTES = Number(process.env.OMP_TEST_NIGHT ?? 0);
const STILL = Number(process.env.OMP_TEST_STILL_MS ?? 200);
/** What may stay of the memory it takes on: what it had after the first tenth of the time, and this much. */
const GROWS_MB = 250;

const out = process.env.OMP_TEST_OUT ?? "";
const tell = (line: Record<string, unknown>): void => {
  const text = JSON.stringify({ at: new Date().toISOString(), ...line });
  if (out === "") {
    console.log(text);
    return;
  }
  mkdirSync(out, { recursive: true });
  appendFileSync(join(out, "night.jsonl"), `${text}\n`);
};

/** What the app says went wrong; what people and agents wrote may hold any words. */
async function complaint(app: Desktop): Promise<string> {
  const places = [
    { id: "transcript" },
    { id: "thread-entries" },
    { id: "dashboard" },
    { kind: "ThreadRow" },
    { kind: "ChatListRow" },
  ];
  const written = (await Promise.all(places.map((place) => app.all(place)))).flat();
  const said = (await app.all({ text: FAILED, kind: "Label" })).find(
    (item) => !written.some((place) => inside(place, item)),
  );
  return said === undefined ? "" : `it says: ${(said.text ?? "").slice(0, 160)}`;
}

let own: Own | undefined;
beforeAll(async () => {
  if (HAS_OWN && MINUTES > 0) own = await openOwn();
}, 300_000);
afterAll(() => own?.close(), 60_000);

test.if(HAS_OWN && MINUTES > 0)(
  `${MINUTES} minutes of use without a halt, a crash, an empty place or memory that never comes back`,
  async () => {
    if (own === undefined) throw new Error("the app did not open");
    const { app } = own;
    const until_ = Date.now() + MINUTES * 60_000;
    const began = Date.now();
    const wrong: string[] = [];
    let turns = 0;
    let measured = 0;
    let early = 0;
    let latest = 0;
    let complained = app.complaints().length;
    await app.stood();
    while (Date.now() < until_ && wrong.length < 2_000) {
      const doing = next();
      turns += 1;
      const from = Date.now();
      const said = app.log().length;
      let failure = "";
      try {
        await doing.run(own);
        failure = await complaint(app);
      } catch (thrown) {
        failure = (thrown instanceof Error ? thrown.message : String(thrown)).slice(0, 400);
      }
      const ended = app.ended;
      const still = ended === undefined ? await app.stood().catch(() => -1) : -1;
      if (still > STILL) wrong.push(`${turns}, ${doing.name}: stood still ${still} ms`);
      if (failure !== "") {
        wrong.push(`${turns}, ${doing.name}: ${failure}`);
        await keep(app, `night ${turns} ${doing.name}`).catch(() => undefined);
      }
      // What the app itself wrote down of a turn that went wrong.
      if (still > STILL || failure !== "")
        appendFileSync(
          join(out === "" ? "." : out, "night-wrong.log"),
          `\n== ${turns}, ${doing.name}: ${still} ms ${failure}\n${app.log().slice(said)}`,
        );
      tell({
        turn: turns,
        did: doing.name,
        ms: Date.now() - from,
        still,
        failure,
        load: Math.round(loadavg()[0] ?? 0),
      });
      if (ended !== undefined) {
        wrong.push(`${turns}, ${doing.name}: the app ended (${ended})`);
        tell({ ended, log: app.log().slice(-3_000) });
        await app.start();
        complained = app.complaints().length;
      } else if (failure !== "") {
        app.key("Escape", "Escape");
        await app.settle(500);
        await app.stood();
      }
      const complaints = app.complaints();
      for (const line of complaints.slice(complained)) {
        wrong.push(`${turns}, ${doing.name}: ${line.slice(0, 300)}`);
        tell({ complaint: line.slice(0, 600) });
      }
      complained = complaints.length;
      if (Date.now() - measured > 60_000 && app.pid !== undefined) {
        measured = Date.now();
        latest = megabytes(app.pid);
        if (early === 0 && Date.now() - began > (MINUTES * 60_000) / 10) early = latest;
        const files = readdirSync(`/proc/${app.pid}/fd`).length;
        tell({ megabytes: latest, files, items: (await app.see()).length });
      }
    }
    if (early > 0 && latest > early + GROWS_MB)
      wrong.push(`memory: ${early} MB after a tenth of the time, ${latest} MB at the end`);
    tell({ done: turns, wrong: wrong.length, early, latest });
    console.log(`${turns} things done, memory ${early} to ${latest} MB, ${wrong.length} wrong`);
    expect(wrong).toEqual([]);
  },
  (MINUTES + 10) * 60_000,
);
