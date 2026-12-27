/** Files that iOS shows by itself, brought to the phone (`previews`). */
import { beforeEach, expect, test } from "bun:test";
import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  MAX_FILE_CHUNK_BYTES,
  type WorkspacePagesResult,
  type WorkspaceRelativePath,
  type WorkspaceStatResult,
} from "@omp-app/contracts";
import { files, phone } from "./fakeFiles";
import "./fakeReactNative";

const { bringPage, bringPages, bringPreview, isPreviewed, previewHere, previewKept } = await import(
  "../src/previews"
);

const [origin, folder] = ["https://a.test", "/chat" as FolderPath];
const at = (path: string) => path as WorkspaceRelativePath;
const paper = at("notes/paper.pdf");
const stat = (more: Partial<WorkspaceStatResult> = {}): WorkspaceStatResult => ({
  kind: "file",
  size: 4,
  modifiedMs: 1_798_000_000_000.25,
  hash: "ab12",
  mediaType: "application/pdf",
  ...more,
});
/** A server whose links bring `bytes`; `asked` counts them. */
const links = { asked: 0 };
/** What it says of a file's pages, and their bytes. */
const pages = { made: null as unknown as WorkspacePagesResult, pdf: Buffer.alloc(0) };
const client = {
  port: () => ({
    downloadLink: async () => {
      links.asked++;
      return { path: "/download/1", name: "../../../over", size: 4 };
    },
    pages: async () => pages.made,
    readPages: async ({ offset, length }: { offset: number; length: number }) => {
      if (offset + length > pages.pdf.length) throw new Error("past the end");
      return { bytes: pages.pdf.subarray(offset, offset + length).toString("base64") };
    },
  }),
} as unknown as AppClient;
const bring = (path: WorkspaceRelativePath, file: Parameters<typeof bringPreview>[4]) =>
  bringPreview(client, origin, folder, path, file);
const held = (uri: string) => files.get(uri.slice("file:///".length));

beforeEach(() => {
  files.clear();
  links.asked = 0;
  phone.download = async () => Buffer.from("%PDF");
});

test("documents, sound and video are iOS's to show; a key or a page of plain text is not", () => {
  const of = (path: string, text?: string) =>
    isPreviewed(at(path), { stat: stat(), ...(text === undefined ? {} : { text }) });
  for (const path of ["a.pdf", "b/Letter.DOCX", "c.pptx", "d.xlsx", "e.key", "f.mov", "g.m4a"])
    expect([path, of(path)]).toEqual([path, true]);
  for (const path of ["a.md", "b.html", "c.svg", "d.png", "pdf", "e.pdf.txt", "f.zip"])
    expect([path, of(path)]).toEqual([path, false]);
  expect(of("a.pdf", "%PDF-1.4 all in letters")).toBe(true);
  expect(of("server.key", "-----BEGIN PRIVATE KEY-----")).toBe(false);
  expect(isPreviewed(at("film.mov"), { stat: stat({ size: 200 * 1024 * 1024 }) })).toBe(false);
});

test("one that came whole is put on the phone and found there again, with its version", async () => {
  expect(previewKept(origin, folder, paper)).toBeNull();
  const uri = await bring(paper, { stat: stat(), text: "%PDF" });
  expect(uri).toEndWith(".pdf");
  expect(held(uri)).toBe("%PDF");
  expect(links.asked).toBe(0);
  expect(previewHere(origin, folder, paper, stat())).toBe(uri);
  expect(previewKept(origin, folder, paper)).toEqual({
    stat: stat({ mediaType: "application/octet-stream" }),
    uri,
  });
  // Another folder's, another server's.
  expect(previewKept(origin, "/other" as FolderPath, paper)).toBeNull();
  expect(previewKept("https://b.test", folder, paper)).toBeNull();
});

test("a longer one comes by the server's link, once; a changed one is another file", async () => {
  const first = await bring(paper, { stat: stat() });
  expect(held(first)).toBe("%PDF");
  await bring(paper, { stat: stat() });
  expect(links.asked).toBe(1);
  const changed = stat({ hash: "cd34", modifiedMs: 1_798_000_001_000 });
  expect(previewHere(origin, folder, paper, changed)).toBeNull();
  const next = await bring(paper, { stat: changed });
  expect(next).not.toBe(first);
  expect(previewKept(origin, folder, paper)?.stat.hash).toBe("cd34");
  // Whatever the server calls it, it stays in the cache's own folder.
  expect([...files.keys()].every((key) => key.startsWith("caches/previews/"))).toBe(true);
});

test("one whose download breaks off is not there, and is brought again", async () => {
  phone.download = async () => {
    throw new Error("The server answered with status 403");
  };
  await expect(bring(paper, { stat: stat() })).rejects.toThrow("403");
  expect(previewHere(origin, folder, paper, stat())).toBeNull();
  expect(previewKept(origin, folder, paper)).toBeNull();
  phone.download = async () => Buffer.from("%PDF");
  expect(held(await bring(paper, { stat: stat() }))).toBe("%PDF");
});

test("the twelve that came last stay", async () => {
  for (let one = 0; one < 15; one++)
    await bring(at(`${one}.docx`), { stat: stat({ hash: null }), bytes: "AAAA" });
  const here = (one: number) => previewKept(origin, folder, at(`${one}.docx`)) !== null;
  expect([0, 1, 2].some(here)).toBe(false);
  expect(Array.from({ length: 12 }, (_, one) => one + 3).every(here)).toBe(true);
});

test("the pages the server makes of a file are a PDF here, read part by part, once", async () => {
  const letter = at("notes/letter.odt");
  pages.pdf = Buffer.from(`%PDF-${"é".repeat(MAX_FILE_CHUNK_BYTES)}`, "latin1");
  pages.made = { state: "ready", pages: `${"a".repeat(64)}-00000000`, size: pages.pdf.length };
  const steps: number[] = [];
  const uri = await bringPages(client, origin, folder, letter, { stat: stat() }, (got) =>
    steps.push(got),
  );
  expect(uri).toEndWith(".pdf");
  expect(held(uri) === pages.pdf.toString("latin1")).toBe(true);
  expect(steps).toEqual([0, MAX_FILE_CHUNK_BYTES]);
  // It is there the next time, also as it was shown last.
  pages.made = { state: "failed", reason: "unreadable" };
  expect(await bringPages(client, origin, folder, letter, { stat: stat() })).toBe(uri);
  expect(previewKept(origin, folder, letter)?.uri).toBe(uri);
  // A changed one is asked for anew, and what the server says of it is told.
  const changed = { stat: stat({ hash: "cd34" }) };
  await expect(bringPages(client, origin, folder, letter, changed)).rejects.toThrow("damaged");
  expect(previewHere(origin, folder, letter, changed.stat)).toBeNull();
});

test("a page of ours is another file for other words, and no file of a folder", async () => {
  const [one, same, other] = [
    await bringPage("<p>1"),
    await bringPage("<p>1"),
    await bringPage("<p>2"),
  ];
  expect(one).toEndWith(".html");
  expect(held(one)).toBe("<p>1");
  expect([same === one, other === one]).toEqual([true, false]);
});
