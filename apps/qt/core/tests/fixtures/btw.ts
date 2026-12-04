/**
 * Writes `btw.json`: what the Questions panel holds of a chat's side questions (omp's `/btw`) at marks through reads,
 * events, asks, picks and the panel shown or put away, made by the web app's own `BtwStore` (`apps/ui/src/btw/btw.ts`),
 * with the status lines it says. `tests/btw.rs` holds the desktop app's `Btw` to them.
 *
 *   bun apps/qt/core/tests/fixtures/btw.ts
 */
import { BtwStore } from "../../../../ui/src/btw/btw";

const NOW = 1_795_000_000_000;
Date.now = () => NOW;

const event = (value: Record<string, unknown>) => ({ kind: "event", event: value });
const record = (id: string, createdAt: number, status: string, answer: string, followUps?: unknown[]) => ({
	id,
	question: `What is ${id}?`,
	answer,
	status,
	createdAt,
	updatedAt: createdAt,
	...(followUps === undefined ? {} : { followUps }),
});
const turn = (question: string, createdAt: number, status: string, answer: string) => ({
	question,
	answer,
	status,
	createdAt,
	updatedAt: createdAt,
});
const delta = (recordId: string, text: string) => event({ type: "btw_delta", recordId, delta: text });
const put = (value: unknown) => event({ type: "btw_record", record: value });

type Step =
	| { mark: string }
	| { records: unknown[] }
	| { payload: unknown }
	| { asked: unknown }
	| { select: string }
	| { shown: boolean };

const followUp = turn("And `then`?", 400, "running", "");
const scenarios: { name: string; steps: Step[] }[] = [
	{
		name: "asked here, answered while shown, then a follow-up put away",
		steps: [
			{ mark: "nothing read" },
			{ records: [record("a", 100, "complete", "Old answer."), record("b", 200, "error", ""), record("c", 200, "complete", "Tie.")] },
			{ mark: "read, newest first, a tie by id" },
			{ asked: record("d", 300, "running", "") },
			{ mark: "asked" },
			{ payload: delta("d", "Hello") },
			{ payload: delta("d", " world") },
			{ mark: "streaming" },
			{ payload: delta("zz", "lost") },
			{ payload: delta("a", "not running") },
			{ mark: "pieces of nothing running" },
			{ shown: true },
			{ payload: put(record("d", 300, "complete", "Hello world.")) },
			{ mark: "ended while shown: nothing said" },
			{ payload: put(record("d", 300, "complete", "Hello world.", [followUp])) },
			{ asked: record("d", 300, "complete", "Hello world.", [followUp]) },
			{ mark: "the follow-up's record came first: asked keeps it" },
			{ payload: delta("d", "Sure") },
			{ mark: "the follow-up streams" },
			{ shown: false },
			{ mark: "put away while answering" },
			{ payload: put(record("d", 300, "complete", "Hello world.", [turn("And `then`?", 400, "complete", "Sure.")])) },
			{ mark: "ended while put away" },
			{ select: "a" },
			{ mark: "picked" },
			{ payload: { kind: "moved", threadId: "t2", sessionFile: "/x.jsonl" } },
			{ mark: "moved to another session" },
		],
	},
	{
		name: "events before the read, and an answer asked elsewhere",
		steps: [
			{ payload: delta("e", "early") },
			{ mark: "a piece before anything was read" },
			{ payload: put(record("e", 500, "running", "")) },
			{ payload: delta("e", "Hi") },
			{ mark: "a record before the read" },
			{ payload: put(record("e", 500, "complete", "Hi.")) },
			{ mark: "ended, not asked here: nothing said" },
			{ asked: record("f", 600, "running", "") },
			{ asked: record("f", 600, "running", "") },
			{ mark: "asked twice" },
			{ payload: put(record("f", 600, "cancelled", "")) },
			{ mark: "cancelled while put away: nothing said" },
			{ records: [record("e", 500, "complete", "Hi.")] },
			{ mark: "read again: the read wins" },
			{ payload: { kind: "status" } },
			{ mark: "other payloads" },
		],
	},
];

const out: unknown[] = [];
let marks = 0;
for (const { name, steps } of scenarios) {
	const said: string[] = [];
	const store = new BtwStore((text) => said.push(text));
	const snaps: { name: string; view: unknown; said: string[]; applied: boolean[] }[] = [];
	let applied: boolean[] = [];
	for (const step of steps) {
		if ("mark" in step) {
			const { records, selected } = store.getSnapshot();
			snaps.push({ name: step.mark, view: { records, selected }, said: said.splice(0), applied });
			applied = [];
		} else if ("records" in step) store.setRecords(step.records as never);
		else if ("asked" in step) store.asked(step.asked as never);
		else if ("select" in step) store.select(step.select);
		else if ("shown" in step) store.setShown(step.shown);
		else {
			const payload = step.payload as { kind: string; event?: unknown };
			if (payload.kind === "moved") {
				store.reset();
				applied.push(true);
			} else applied.push(payload.kind === "event" && store.apply(payload.event as never));
		}
	}
	marks += snaps.length;
	out.push({ name, steps, snaps, now: NOW });
}
await Bun.write(new URL("./btw.json", import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
console.log(`btw.json: ${out.length} chats, ${marks} marks, from the web app's own store.`);
