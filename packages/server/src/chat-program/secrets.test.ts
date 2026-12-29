/** The person's saved secrets in a chat of a harness other than omp. */
import { expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AssistantMessage } from "@omp-app/contracts/chat";
import type { SavedSecrets } from "@omp-app/contracts/chat-host";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { ChatFile } from "./chat-file";
import { ChatFrame } from "./frame";
import { HostRequests } from "./requests";
import { Secrets } from "./secrets";
import { Turns } from "./turns";

const LONG = { name: "LONG", value: "made-up-value-1", placeholder: "$$LONG_ABCDEFGH1234:L$$" };
const PART = { name: "PART", value: "made-up-value", placeholder: "$$PART_IJKLMNOP5678:L$$" };
const [long, part] = [LONG.placeholder, PART.placeholder];

const secretsOf = (...secrets: (typeof LONG)[]): Secrets => {
  const all = new Secrets();
  all.take({ hiding: true, secrets });
  return all;
};

test("a value is hidden wherever it stands, the longer first, and what has none stays the very same", () => {
  const { hidden } = secretsOf(PART, LONG);
  const picture = { type: "image", data: "made-up-value" };
  const said = { a: [{ text: `x ${LONG.value} ${PART.value}` }, 1, null], picture };
  const clean = hidden(said);
  expect(clean).toEqual({ a: [{ text: `x ${long} ${part}` }, 1, null], picture });
  expect(hidden(clean)).toBe(clean);
  expect(new Secrets().hidden(said)).toBe(said);
});

test("only commands get the values, also under a name the secret had before", () => {
  const { filled, refusal } = secretsOf(LONG);
  expect(filled(`echo ${long} ${long.replace("LONG", "OLD")} ${part} $$`)).toBe(
    `echo ${LONG.value} ${LONG.value} ${part} $$`,
  );
  expect(refusal("bash", { command: `echo ${long}` }, ["bash"])).toBeNull();
  expect(refusal("write", { content: "costs $$2026$$" }, ["bash"])).toBeNull();
  expect(refusal("write", { edits: [{ content: long }] }, ["bash"])).toBe(
    "Saved secrets are filled in only for commands (bash), and this write call holds the placeholder of LONG. Put the value where it is needed with a command instead.",
  );
});

test("a removed secret stays hidden and is filled in no more; with hiding off nothing is hidden", () => {
  const secrets = secretsOf(LONG, PART);
  secrets.take({ hiding: true, secrets: [PART] });
  expect(secrets.hidden(LONG.value)).toBe(long);
  expect(secrets.filled(long)).toBe(long);
  expect(secrets.refusal("bash", { command: `${part} ${long}` }, ["bash"])).toStartWith(
    "This uses the secret LONG, which has been removed from the saved secrets",
  );
  secrets.take({ hiding: false, secrets: [PART] });
  expect(secrets.hidden(LONG.value)).toBe(LONG.value);
  expect(secrets.filled(part)).toBe(PART.value);
});

test("a chat waits for the secrets with its first answer; then neither what it tells nor its file has a value", async () => {
  const folder = await mkdtemp(join(tmpdir(), "omp-secrets-"));
  const written: string[] = [];
  const given: string[] = [];
  const secrets = new Secrets();
  const ended = Promise.withResolvers<void>();
  // The server's lines, which end with the chat.
  const lines = (async function* (): AsyncGenerator<string> {
    yield JSON.stringify({
      kind: "request",
      id: "1",
      method: "prompt",
      params: { text: `is it ${LONG.value}?` },
    });
    await Bun.sleep(20);
    expect(given).toEqual([]);
    const asked = written.map((line) => JSON.parse(line)).find(({ kind }) => kind === "request");
    expect(asked).toMatchObject({ method: "app.secrets", params: { known: null } });
    const result: SavedSecrets = { version: "1", hiding: true, secrets: [LONG] };
    yield JSON.stringify({ kind: "response", id: asked.id, ok: true, result });
    await ended.promise;
    const next = written.map((line) => JSON.parse(line)).filter(({ kind }) => kind === "request");
    expect(next.at(-1)).toMatchObject({ method: "app.secrets", params: { known: "1" } });
  })();
  const log = (): void => undefined;
  const frame = new ChatFrame(
    {
      lines,
      writer: { write: (line) => void written.push(line), flush: async () => undefined },
      log,
      stopInput: () => undefined,
    },
    secrets.hidden,
  );
  const begin = (): ChatFile =>
    ChatFile.begin(folder, "/work", () => undefined, undefined, secrets.hidden);
  const turns = new Turns({
    frame,
    file: begin(),
    another: begin,
    secrets,
    state: () => ({}),
    answer: async ({ messages, emit }) => {
      given.push(...messages.map(({ text }) => text));
      const message: AssistantMessage = {
        role: "assistant",
        content: [{ type: "text", text: `yes: ${LONG.value}` }],
        stopReason: "stop",
        timestamp: 0,
      };
      emit({ type: "message_start", message });
      emit({ type: "message_end", message });
      ended.resolve();
    },
  });
  frame.introduce(turns.methods, () => ({ session: { id: "s", file: null, cwd: "/work" } }));
  void secrets.follow(frame.requests, log);
  await frame.serve({ outsideTheOrder: new Set(), close: () => turns.close() });
  expect(given).toEqual([`is it ${long}?`]);
  const file = await Bun.file(turns.file.path).text();
  expect(file).toContain(`yes: ${long}`);
  expect(written.join("\n")).toContain(`yes: ${long}`);
  expect(file + written.join("\n")).not.toContain(LONG.value);
  await removeTree(folder);
});

test("secrets the server could not say at first are hidden once it can", async () => {
  const secrets = new Secrets();
  const answers = [
    { ok: false, error: { code: "failed", message: "The settings cannot be read." } },
    { ok: true, result: { version: "1", hiding: true, secrets: [LONG] } },
  ] as const;
  let asked = 0;
  const heard = Promise.withResolvers<void>();
  const requests = new HostRequests((request) => {
    const { id } = request as { readonly id: string };
    const answer = answers[asked++];
    if (answer === undefined) heard.resolve();
    else setImmediate(() => requests.settle({ kind: "response", id, ...answer }));
    return true;
  });
  const logged: string[] = [];
  const followed = secrets.follow(requests, (line) => logged.push(line), 1);
  await secrets.known;
  expect(secrets.hidden(LONG.value)).toBe(LONG.value);
  await heard.promise;
  expect(secrets.hidden(LONG.value)).toBe(long);
  expect(logged).toEqual(["secrets: The app refused app.secrets: The settings cannot be read."]);
  requests.closeAll("The chat ends.");
  await followed;
  expect(logged).toHaveLength(1);
});
