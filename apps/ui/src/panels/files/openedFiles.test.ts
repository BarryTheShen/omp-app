import {
  AppFailure,
  type FolderPath,
  type WorkspaceRelativePath,
  type WorkspaceStatResult,
} from "@omp-app/contracts";
import { expect, test, vi } from "vitest";
import { type OpenedFile, OpenedFiles } from "./openedFiles";

const folder = "/work" as FolderPath;
const path = (name: string) => name as WorkspaceRelativePath;
const stat = (size: number, modifiedMs = 1): WorkspaceStatResult => ({
  kind: "file",
  size,
  modifiedMs,
  hash: null,
  mediaType: "text/markdown",
});

/** A server with these files, whose answers wait while `held`. */
function server(files: Record<string, string>) {
  const link = { callsWaiting: 0, held: [] as (() => void)[], holds: false };
  const asked: string[] = [];
  const open = async (args: { path: string; most: number }): Promise<OpenedFile> => {
    asked.push(`${args.path} ${args.most}`);
    if (link.holds) await new Promise<void>((go) => link.held.push(go));
    const text = files[args.path];
    if (text === undefined)
      throw new AppFailure({ code: "not_found", message: "none", retryable: false });
    return text.length > args.most
      ? { stat: stat(text.length) }
      : { stat: stat(text.length), text };
  };
  const client = {
    get callsWaiting() {
      return link.callsWaiting;
    },
    quietMs: () => 0,
    hasCapability: () => true,
    port: () => ({
      open,
      stat: async (args: { path: string }) => stat(files[args.path]?.length ?? 0),
    }),
  };
  return { link, asked, files, opened: new OpenedFiles(client as never) };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

test("the small files a text links to are here before they are tapped, once nothing else is waited for", async () => {
  vi.useFakeTimers();
  try {
    const { link, asked, opened } = server({ "plan.md": "the plan", "big.md": "x".repeat(70_000) });
    link.callsWaiting = 1;
    opened.ahead(folder, [path("gone.md"), path("big.md"), path("plan.md")]);
    await vi.advanceTimersByTimeAsync(500);
    expect(asked).toEqual([]);
    link.callsWaiting = 0;
    await vi.advanceTimersByTimeAsync(200);
    // The one shown last first, one after the other.
    expect(asked).toEqual(["plan.md 65536", "big.md 65536", "gone.md 65536"]);
    expect(opened.kept(folder, path("plan.md"))?.text).toBe("the plan");
    expect(opened.kept(folder, path("big.md"))).toBeNull();
    // Shown again (scrolled away and back): none of them is asked for again.
    opened.ahead(folder, [path("gone.md"), path("big.md"), path("plan.md")]);
    await vi.advanceTimersByTimeAsync(500);
    expect(asked).toHaveLength(3);
  } finally {
    vi.useRealTimers();
  }
});

test("a link that left the screen before its turn is not loaded", async () => {
  const { link, asked, opened } = server({ "a.md": "a", "b.md": "b" });
  link.holds = true;
  opened.ahead(folder, [path("a.md")]);
  await settled();
  const leave = opened.ahead(folder, [path("b.md")]);
  leave();
  link.held[0]?.();
  await settled();
  expect(asked).toEqual(["a.md 65536"]);
});

test("a tap on a file that is on its way waits for that answer, and a changed file is found out", async () => {
  const { link, asked, files, opened } = server({ "a.md": "one" });
  link.holds = true;
  opened.ahead(folder, [path("a.md")]);
  await settled();
  const tapped = opened.open(folder, path("a.md"));
  link.held[0]?.();
  const file = await tapped;
  expect([file.text, asked.length]).toEqual(["one", 1]);
  expect(await opened.current(folder, path("a.md"), file)).toBe(true);
  files["a.md"] = "three";
  expect(await opened.current(folder, path("a.md"), file)).toBe(false);
  opened.drop(folder, path("a.md"));
  expect(opened.kept(folder, path("a.md"))).toBeNull();
});

test("a look at a small file that is here costs its stat, until the folder holds another one", async () => {
  const { asked, files, opened } = server({ "a.md": "a", "big.md": "x".repeat(70_000) });
  expect((await opened.look(folder, path("a.md"))).text).toBe("a");
  expect((await opened.look(folder, path("a.md"))).text).toBe("a");
  // A longer one: what it holds is not asked for.
  expect((await opened.look(folder, path("big.md"))).text).toBeUndefined();
  expect(asked).toEqual(["a.md 65536", "big.md 65536"]);
  files["a.md"] = "longer now";
  expect((await opened.look(folder, path("a.md"))).text).toBe("longer now");
});

test("a file read again does not take the place of one typed in since it was asked for", async () => {
  const { link, asked, opened } = server({ "plan.md": "the plan" });
  let typed = false;
  link.holds = true;
  const over = opened.openOver(() => typed, folder, path("plan.md"));
  typed = true;
  link.held.shift()?.();
  expect(await over).toBeNull();
  // With something typed it is not asked for at all.
  expect(await opened.openOver(() => typed, folder, path("plan.md"))).toBeNull();
  expect(asked).toHaveLength(1);
  typed = false;
  link.holds = false;
  expect((await opened.openOver(() => typed, folder, path("plan.md")))?.text).toBe("the plan");
});
