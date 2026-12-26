import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FolderPath, WorkspaceRelativePath } from "@omp-app/contracts";
import { removeTree } from "../fs/remove-tree";
import { attachment, DOWNLOAD_LINK_MS, WorkspaceDownloads } from "./downloads";

let scratch: string;
let folder: FolderPath;
const bytes = randomBytes(3 * 1024 * 1024 + 17);
const path = (text: string) => text as WorkspaceRelativePath;
const codeOf = (failure: unknown) => (failure as { appError?: { code?: string } }).appError?.code;

function downloads(clock = { now: 1_000_000 }) {
  return { clock, downloads: new WorkspaceDownloads({ now: () => clock.now, log: () => {} }) };
}
function serve(
  server: WorkspaceDownloads,
  at: string,
  headers: Record<string, string>,
  method: string,
) {
  const url = new URL(at, "http://127.0.0.1:1");
  return server.serve(new Request(url.href, { method, headers }), url);
}
async function get(
  server: WorkspaceDownloads,
  at: string,
  headers: Record<string, string> = {},
  method = "GET",
): Promise<Response> {
  const answer = await serve(server, at, headers, method);
  if (answer === undefined) throw new Error(`${at} was not answered`);
  return answer;
}

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "omp-app-downloads-"));
  folder = join(scratch, "folder") as FolderPath;
  await mkdir(join(folder, "docs"), { recursive: true });
  await mkdir(join(scratch, "outside"));
  await writeFile(join(scratch, "outside", "secret.txt"), "not yours");
  await writeFile(join(folder, "docs", "big.bin"), bytes);
  // A name every system takes (Windows has no '"' or '\' in names): '"' and '\' are checked on `attachment` alone.
  await writeFile(join(folder, "docs", "Résumé (final) 'v2'.pdf"), "pdf");
  await symlink(join(scratch, "outside", "secret.txt"), join(folder, "link-out"));
});

afterAll(async () => {
  await removeTree(scratch);
});

describe("download links", () => {
  test("a link streams the whole file with its size and name as an attachment", async () => {
    const { downloads: server } = downloads();
    const link = await server.link({ folder, path: path("docs/big.bin") }, "laptop");
    expect(link).toMatchObject({ name: "big.bin", size: bytes.length });
    expect(link.path).toMatch(/^\/download\/[A-Za-z0-9_-]{32}$/);
    const answer = await get(server, link.path);
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-length")).toBe(String(bytes.length));
    expect(answer.headers.get("content-disposition")).toBe(
      "attachment; filename=\"big.bin\"; filename*=UTF-8''big.bin",
    );
    expect(Buffer.from(await answer.arrayBuffer()).equals(bytes)).toBe(true);
  });

  test("a range is served as 206 with only those bytes, so a stopped download resumes", async () => {
    const { downloads: server } = downloads();
    const link = await server.link({ folder, path: path("docs/big.bin") }, "laptop");
    const answer = await get(server, link.path, { Range: "bytes=1048576-" });
    expect(answer.status).toBe(206);
    expect(answer.headers.get("content-range")).toBe(
      `bytes 1048576-${bytes.length - 1}/${bytes.length}`,
    );
    expect(Buffer.from(await answer.arrayBuffer()).equals(bytes.subarray(1048576))).toBe(true);
    const tail = await get(server, link.path, { Range: "bytes=-17" });
    expect(Buffer.from(await tail.arrayBuffer()).equals(bytes.subarray(bytes.length - 17))).toBe(
      true,
    );
    const past = await get(server, link.path, { Range: `bytes=${bytes.length}-` });
    expect(past?.status).toBe(416);
  });

  test("a name outside plain ASCII keeps its name, with a plain stand-in for old readers", async () => {
    const { downloads: server } = downloads();
    const link = await server.link(
      { folder, path: path("docs/Résumé (final) 'v2'.pdf") },
      "laptop",
    );
    const answer = await get(server, link.path, {}, "HEAD");
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-disposition")).toBe(
      "attachment; filename=\"R_sum_ (final) 'v2'.pdf\"; filename*=UTF-8''R%C3%A9sum%C3%A9%20%28final%29%20%27v2%27.pdf",
    );
    expect(answer.headers.get("content-type")).toBe("application/pdf");
    expect(await answer.text()).toBe("");
    // A quote or a backslash would end or escape the plain name: both become '_' there, and are encoded in the other.
    expect(attachment('a "b" \\c.pdf')).toBe(
      "attachment; filename=\"a _b_ _c.pdf\"; filename*=UTF-8''a%20%22b%22%20%5Cc.pdf",
    );
  });

  test("an unknown or expired link is refused, and a file gone since is said to be gone", async () => {
    const { clock, downloads: server } = downloads();
    expect((await get(server, `/download/${"A".repeat(32)}`))?.status).toBe(404);
    const link = await server.link({ folder, path: path("docs/big.bin") }, "laptop");
    clock.now += DOWNLOAD_LINK_MS;
    expect((await get(server, link.path))?.status).toBe(404);

    await writeFile(join(folder, "docs", "short-lived.txt"), "soon gone");
    const gone = await server.link({ folder, path: path("docs/short-lived.txt") }, "laptop");
    await rm(join(folder, "docs", "short-lived.txt"));
    expect((await get(server, gone.path))?.status).toBe(410);
  });

  test("a removed device's links lead nowhere; another's go on", async () => {
    const { downloads: server } = downloads();
    const lost = await server.link({ folder, path: path("docs/big.bin") }, "phone");
    const kept = await server.link({ folder, path: path("docs/big.bin") }, "laptop");
    server.forget("phone");
    expect((await get(server, lost.path)).status).toBe(404);
    expect((await get(server, kept.path, {}, "HEAD")).status).toBe(200);
  });

  test("a link never reaches outside the folder, even when its path becomes a symlink out after it was made", async () => {
    const { downloads: server } = downloads();
    expect(
      await server.link({ folder, path: path("link-out") }, "laptop").then(() => "none", codeOf),
    ).toBe("permission");
    // A folder is not a file: no link to it.
    expect(
      await server.link({ folder, path: path("docs") }, "laptop").then(() => "none", codeOf),
    ).toBe("invalid_args");

    await writeFile(join(folder, "docs", "swapped.txt"), "yours");
    const link = await server.link({ folder, path: path("docs/swapped.txt") }, "laptop");
    await rm(join(folder, "docs", "swapped.txt"));
    await symlink(join(scratch, "outside", "secret.txt"), join(folder, "docs", "swapped.txt"));
    const answer = await get(server, link.path);
    expect(answer.status).toBe(410);
    expect(await answer.text()).not.toContain("not yours");
  });

  test("other paths are not its to answer", async () => {
    const { downloads: server } = downloads();
    expect(await serve(server, "/index.html", {}, "GET")).toBeUndefined();
  });
});
