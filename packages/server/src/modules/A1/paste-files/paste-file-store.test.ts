import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { AppFailure, SessionFilePath } from "@omp-app/contracts";
import { removeTree } from "../fs/remove-tree";
import { createPasteFileStore, localRootOf, safeLocalFileName } from "./paste-file-store";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "paste-files-"));
});

afterEach(async () => {
  await removeTree(root);
});

function sessionFileIn(dir: string): SessionFilePath {
  return SessionFilePath.parse(join(dir, "sessions", "2026-10-12T00-00-00-000Z_chat-1.jsonl"));
}

describe("a chat's own folder", () => {
  test("is there once it was asked for, and what it holds already stays", async () => {
    const sessionFile = sessionFileIn(root);
    const store = createPasteFileStore();
    const folder: string = await store.folder(sessionFile);
    expect(folder).toBe(localRootOf(sessionFile));
    await writeFile(join(folder, "report.pdf"), "pages");
    await store.folder(sessionFile);
    expect(await readdir(folder)).toEqual(["report.pdf"]);
  });
});

test.skipIf(process.platform === "win32")(
  "a chat's folder that is a link to a place elsewhere takes nothing",
  async () => {
    const sessionFile = sessionFileIn(root);
    const elsewhere = join(root, "autostart");
    await mkdir(elsewhere);
    await mkdir(dirname(localRootOf(sessionFile)), { recursive: true });
    await symlink(elsewhere, localRootOf(sessionFile));
    const store = createPasteFileStore();
    for (const ask of [
      () => store.folder(sessionFile),
      () => store.save({ sessionFile, text: "pasted" }),
      () => store.saveFile({ sessionFile, name: "start.desktop", text: "[Desktop Entry]" }),
    ])
      await expect(ask()).rejects.toThrow(AppFailure);
    expect(await readdir(elsewhere)).toEqual([]);
  },
);

describe("paste file store", () => {
  test("saves the full text as paste-1.md in the chat's local folder, beside its session file", async () => {
    const sessionFile = sessionFileIn(root);
    const saved = await createPasteFileStore().save({
      sessionFile,
      text: "line one\nline two",
    });
    expect(saved).toEqual({ name: "paste-1.md", reference: "local://paste-1.md" });
    const artifacts = sessionFile.slice(0, -".jsonl".length);
    expect(await readFile(join(artifacts, "local", "paste-1.md"), "utf8")).toBe(
      "line one\nline two",
    );
  });

  test("counts up from the last name and never overwrites a file already in the folder", async () => {
    const sessionFile = sessionFileIn(root);
    const folder = localRootOf(sessionFile);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "paste-1.md"), "previous");
    const store = createPasteFileStore();

    expect((await store.save({ sessionFile, text: "fresh" })).name).toBe("paste-2.md");
    expect((await store.save({ sessionFile, text: "next" })).name).toBe("paste-3.md");

    expect(await readFile(join(folder, "paste-1.md"), "utf8")).toBe("previous");
    expect(await readFile(join(folder, "paste-2.md"), "utf8")).toBe("fresh");
    expect(await readFile(join(folder, "paste-3.md"), "utf8")).toBe("next");
  });

  test("a new store starts after the files a previous run left, as a new omp controller does", async () => {
    const sessionFile = sessionFileIn(root);
    const first = createPasteFileStore();
    await first.save({ sessionFile, text: "one" });
    await first.save({ sessionFile, text: "two" });

    const later = await createPasteFileStore().save({ sessionFile, text: "three" });

    expect(later.name).toBe("paste-3.md");
  });

  test("the folder is the one omp's local:// resolver reads: the session file without .jsonl, then local", () => {
    // A full path where the tests run (under `D:\` on Windows).
    const sessions = resolve("/home/user/.omp/agent/sessions/-work");
    expect(localRootOf(SessionFilePath.parse(join(sessions, "chat-1.jsonl")))).toBe(
      join(sessions, "chat-1", "local"),
    );
  });

  test("a folder that cannot be created fails with a plain message that names no path", async () => {
    const sessionFile = sessionFileIn(root);
    await mkdir(join(root, "sessions"), { recursive: true });
    // A file where the chat's folder should be: the local folder cannot be created inside it.
    await writeFile(sessionFile.slice(0, -".jsonl".length), "not a folder");

    const failure: unknown = await createPasteFileStore()
      .save({ sessionFile, text: "x" })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AppFailure);
    if (!(failure instanceof AppFailure)) throw new Error("expected an AppFailure");
    expect(failure.appError.code).toBe("internal");
    expect(failure.appError.message).toBe(
      "The pasted text could not be saved in the chat's folder.",
    );
    expect(failure.appError.message).not.toContain(root);
  });
});

describe("attached text files (#2658)", () => {
  test("are saved under their own name in the chat's local folder, with the local:// reference the message cites", async () => {
    const sessionFile = sessionFileIn(root);
    const saved = await createPasteFileStore().saveFile({
      sessionFile,
      name: "notes.txt",
      text: "The secret word is PINEAPPLE.",
    });
    expect(saved).toEqual({ name: "notes.txt", reference: "local://notes.txt" });
    expect(await readFile(join(localRootOf(sessionFile), "notes.txt"), "utf8")).toBe(
      "The secret word is PINEAPPLE.",
    );
  });

  test("a name that is taken gets the next free number, and the file already there is kept", async () => {
    const sessionFile = sessionFileIn(root);
    const folder = localRootOf(sessionFile);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "notes.txt"), "earlier");
    const store = createPasteFileStore();

    expect((await store.saveFile({ sessionFile, name: "notes.txt", text: "a" })).name).toBe(
      "notes-2.txt",
    );
    expect((await store.saveFile({ sessionFile, name: "notes.txt", text: "b" })).name).toBe(
      "notes-3.txt",
    );
    expect((await store.saveFile({ sessionFile, name: "README", text: "c" })).name).toBe("README");
    expect((await store.saveFile({ sessionFile, name: "README", text: "d" })).name).toBe(
      "README-2",
    );

    expect(await readFile(join(folder, "notes.txt"), "utf8")).toBe("earlier");
    expect(await readFile(join(folder, "notes-3.txt"), "utf8")).toBe("b");
  });

  test("a name is made safe for the folder: no path, no hidden file, no spaces", () => {
    expect(safeLocalFileName("../../etc/passwd")).toBe("passwd");
    expect(safeLocalFileName("C:\\Users\\me\\report.md")).toBe("report.md");
    expect(safeLocalFileName(".env")).toBe("env");
    expect(safeLocalFileName("meeting notes (draft).txt")).toBe("meeting-notes-draft.txt");
    expect(safeLocalFileName("résumé.md")).toBe("resume.md");
    expect(safeLocalFileName("日本語.txt")).toBe("attachment.txt");
    expect(safeLocalFileName("///")).toBe("attachment");
    const long = safeLocalFileName(`${"a".repeat(300)}.markdown`);
    expect(long.length).toBe(100);
    expect(long.endsWith(".markdown")).toBe(true);
  });

  test("a folder that cannot be created fails with a plain message that names the file, not a path", async () => {
    const sessionFile = sessionFileIn(root);
    await mkdir(join(root, "sessions"), { recursive: true });
    await writeFile(sessionFile.slice(0, -".jsonl".length), "not a folder");

    const failure: unknown = await createPasteFileStore()
      .saveFile({ sessionFile, name: "notes.txt", text: "x" })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AppFailure);
    if (!(failure instanceof AppFailure)) throw new Error("expected an AppFailure");
    expect(failure.appError.message).toBe(
      "The attached file could not be saved in the chat's folder.",
    );
    expect(failure.appError.message).not.toContain(root);
  });
});
