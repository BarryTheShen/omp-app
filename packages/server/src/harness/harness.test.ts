import { expect, test } from "bun:test";
import { join } from "node:path";
import { FolderPath, ThreadId } from "@omp-app/contracts";
import { harnessStandIn } from "../test-fixtures/harnesses";
import { Harnesses } from "./harness";

test("a chat's harness goes by its name, or by where its file lies; one left unnamed is omp's", () => {
  const omp = harnessStandIn("omp", { root: join("/home/me", ".omp/agent/sessions") });
  const echo = harnessStandIn("echo", { root: join("/home/me", "app/chats/echo/sessions") });
  const harnesses = new Harnesses(omp, [echo]);

  expect(harnesses.named(undefined)).toBe(omp);
  expect(harnesses.named("echo")).toBe(echo);
  expect(harnesses.named("gone")).toBeUndefined();

  const ofEcho = join(echo.root, "-work", "a.jsonl");
  expect([harnesses.of(ofEcho), harnesses.idOf(ofEcho)]).toEqual([echo, "echo"]);
  // A folder beside it whose name goes on where its own ends is not its root.
  for (const root of [omp.root, `${echo.root}-old`]) {
    const file = join(root, "-work", "a.jsonl");
    expect([harnesses.of(file), harnesses.idOf(file)]).toEqual([omp, undefined]);
  }
});

test("a call to the server is about the chat it names: by the chat's id, its file, or the harness itself", () => {
  const omp = harnessStandIn("omp", { root: join("/home/me", ".omp/agent/sessions") });
  const echo = harnessStandIn("echo", { root: join("/home/me", "app/chats/echo/sessions") });
  const harnesses = new Harnesses(omp, [echo]);
  const files = new Map([
    [ThreadId.parse("of-echo"), join(echo.root, "a.jsonl")],
    [ThreadId.parse("of-omp"), join(omp.root, "a.jsonl")],
  ]);
  const about = (args: unknown) => harnesses.asksOf(args, (threadId) => files.get(threadId));

  expect(about({ threadId: "of-echo" })).toBe("echo");
  expect(about({ sessionFile: join(echo.root, "b.jsonl") })).toBe("echo");
  expect(about({ folderPath: "/work", harness: "echo" })).toBe("echo");
  for (const args of [
    { threadId: "of-omp" },
    { threadId: "unknown" },
    { harness: "omp" },
    {},
    null,
  ])
    expect(about(args)).toBeUndefined();
});

test("omp's own variables in the server's environment reach omp's programs alone, what every chat is told each one's", async () => {
  const start = async () => ({ command: ["run"], args: [], env: { OWN: "1" }, file: null });
  const harnesses = new Harnesses(
    harnessStandIn("omp", { start }),
    [harnessStandIn("echo", { start })],
    ["OF_OMPS_FILE"],
    () => ({ YOUR_YES: "[]" }),
  );
  const chat = { threadId: ThreadId.parse("chat"), folder: FolderPath.parse("/work") };
  const omps = {
    PI_CODING_AGENT_DIR: "/home/me/.omp/agent",
    OMP_PROFILE: "work",
    OF_OMPS_FILE: "a key",
  };
  const before = Object.keys(omps).map((name) => [name, Bun.env[name]] as const);
  Object.assign(Bun.env, omps, { OMP_APP_TEST_MARK: "the app's" });
  try {
    const echo = await harnesses.start({ ...chat, harness: "echo" });
    expect(echo.env).toMatchObject({
      OWN: "1",
      YOUR_YES: "[]",
      PI_CODING_AGENT_DIR: undefined,
      OMP_PROFILE: undefined,
      OF_OMPS_FILE: undefined,
    });
    expect(Object.keys(echo.env)).toEqual(expect.arrayContaining(Object.keys(omps)));
    expect(Object.keys(echo.env)).not.toContain("OMP_APP_TEST_MARK");
    expect((await harnesses.start(chat)).env).toEqual({ OWN: "1", YOUR_YES: "[]" });
    await expect(harnesses.start({ ...chat, harness: "gone" })).rejects.toThrow('no "gone"');
  } finally {
    delete Bun.env.OMP_APP_TEST_MARK;
    for (const [name, value] of before)
      if (value === undefined) delete Bun.env[name];
      else Bun.env[name] = value;
  }
});
