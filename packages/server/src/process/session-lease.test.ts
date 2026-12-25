import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTree } from "../modules/A1/fs/remove-tree";
import {
  type LeaseReport,
  leaseProgram,
  parseLeaseReport,
  sessionLeaseProbe,
} from "./session-lease";

describe("parseLeaseReport", () => {
  test("reads omp's answer: the chats held and the chats it could not tell about", () => {
    expect(parseLeaseReport('{"held":["a"],"unknown":["b","c"]}')).toEqual({
      held: ["a"],
      unknown: ["b", "c"],
    });
  });

  test("anything else is no answer", () => {
    for (const line of [
      "",
      "not json",
      "[]",
      "null",
      '{"held":["a"]}',
      '{"held":[1],"unknown":[]}',
    ]) {
      expect(parseLeaseReport(line)).toBeUndefined();
    }
  });
});

describe("sessionLeaseProbe", () => {
  test("the chats asked in one turn go to omp in one question; held is active, unknown unknown, the rest inactive", async () => {
    const asked: string[][] = [];
    const probe = sessionLeaseProbe(async (ids) => {
      asked.push([...ids]);
      return { held: ["held-chat"], unknown: ["unsure-chat"] };
    });
    const answers = await Promise.all([
      probe("held-chat"),
      probe("unsure-chat"),
      probe("free-chat"),
      probe("held-chat"),
    ]);
    expect(answers).toEqual(["active", "unknown", "inactive", "active"]);
    expect(asked).toEqual([["held-chat", "unsure-chat", "free-chat"]]);

    await probe("free-chat");
    expect(asked).toEqual([["held-chat", "unsure-chat", "free-chat"], ["free-chat"]]);
  });

  test("no answer from omp is unknown for every chat asked", async () => {
    const probe = sessionLeaseProbe(async () => undefined);
    expect(await Promise.all([probe("one"), probe("two")])).toEqual(["unknown", "unknown"]);
  });
});

describe("leaseProgram", () => {
  let folder: string | undefined;
  afterEach(async () => {
    const done = folder;
    folder = undefined;
    if (done !== undefined) await removeTree(done);
  });

  /**
   * A stand-in for the chat host's leases mode: each start adds a line to `STARTS`; it answers ids starting `held` as
   * held and `unsure` as unknown, never answers a question naming `silent`, and exits on one naming `quit`.
   */
  const STAND_IN = `
    const { appendFileSync } = require("node:fs");
    appendFileSync(process.env.STARTS, process.argv.at(-1) + "\\n");
    for await (const line of console) {
      const ids = JSON.parse(line);
      if (ids.includes("quit")) process.exit(3);
      if (ids.includes("silent")) continue;
      console.log(JSON.stringify({
        held: ids.filter((id) => id.startsWith("held")),
        unknown: ids.filter((id) => id.startsWith("unsure")),
      }));
    }
  `;

  async function standIn(options: { timeoutMs?: number; idleMs?: number } = {}) {
    folder = await mkdtemp(join(tmpdir(), "omp-app-leases-"));
    const starts = join(folder, "starts");
    const lookup = leaseProgram({
      program: [process.execPath, "-e", STAND_IN],
      env: { ...(process.env as Record<string, string>), STARTS: starts },
      // Not the test's folder: on Windows a running program's folder cannot be removed (EBUSY), and the stand-in runs
      // on until its idle end.
      cwd: tmpdir(),
      ...options,
    });
    const startCount = async () =>
      (await readFile(starts, "utf8").catch(() => "")).split("\n").filter(Boolean);
    return { lookup, startCount };
  }

  test("one program answers question after question, with the leases mode's argument", async () => {
    const { lookup, startCount } = await standIn();
    expect(await lookup(["held-1", "free-1", "unsure-1"])).toEqual<LeaseReport>({
      held: ["held-1"],
      unknown: ["unsure-1"],
    });
    const both = await Promise.all([lookup(["free-2"]), lookup(["held-2"])]);
    expect(both).toEqual([
      { held: [], unknown: [] },
      { held: ["held-2"], unknown: [] },
    ]);
    expect(await startCount()).toEqual(["__omp_app_leases"]);
  });

  test("a program that does not answer in time is stopped and answers nothing; the next question starts another", async () => {
    const { lookup, startCount } = await standIn({ timeoutMs: 300 });
    expect(await lookup(["silent"])).toBeUndefined();
    expect(await lookup(["held-3"])).toEqual({ held: ["held-3"], unknown: [] });
    expect(await startCount()).toHaveLength(2);
  });

  test("a program that ends answers nothing, and the next question starts another", async () => {
    const { lookup, startCount } = await standIn();
    expect(await lookup(["quit"])).toBeUndefined();
    expect(await lookup(["held-4"])).toEqual({ held: ["held-4"], unknown: [] });
    expect(await startCount()).toHaveLength(2);
  });

  test("a program that cannot start answers nothing", async () => {
    const lookup = leaseProgram({
      program: ["/nonexistent/omp-app-chat-host"],
      env: {},
      cwd: tmpdir(),
    });
    expect(await lookup(["held-5"])).toBeUndefined();
  });

  test("after a while without questions the program ends, and a later question starts it again", async () => {
    const { lookup, startCount } = await standIn({ idleMs: 100 });
    expect(await lookup(["held-6"])).toEqual({ held: ["held-6"], unknown: [] });
    await Bun.sleep(400);
    expect(await lookup(["held-7"])).toEqual({ held: ["held-7"], unknown: [] });
    expect(await startCount()).toHaveLength(2);
  });
});
