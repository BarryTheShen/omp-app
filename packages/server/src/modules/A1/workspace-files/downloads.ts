import { randomBytes } from "node:crypto";
import { basename } from "node:path";
import {
  DOWNLOAD_PATH_PREFIX,
  type FolderPath,
  type WorkspaceDownloadLink,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import { mediaTypeOf } from "./media";
import { folderRoot, followInside, invalidFailure } from "./paths";

/** How long a download link works: long enough to start it, and to resume it after a short drop. */
export const DOWNLOAD_LINK_MS = 10 * 60_000;
/** Links kept at once; the oldest goes first. */
const MAX_LINKS = 256;

interface Link {
  /** The device that asked for it (`forget`). */
  readonly device: string;
  readonly folder: FolderPath;
  readonly path: WorkspaceRelativePath;
  readonly name: string;
  readonly mediaType: string;
  readonly expiresMs: number;
}

interface DownloadsDeps {
  readonly now: () => number;
  readonly log: (event: string, fields: Readonly<Record<string, string>>) => void;
}

/**
 * Files streamed over plain HTTP (`/download/<ticket>`), so a download is the downloader's own: its progress, its
 * Cancel, its resume, and no file held whole in memory on either side. A signed-in connection asks for a link to one
 * file (`link`); the link works for `DOWNLOAD_LINK_MS`. Each request finds the file again with the same checks as a
 * read, so a link never reaches outside the chat's folder, even when the path changed since.
 */
export class WorkspaceDownloads {
  readonly #links = new Map<string, Link>();
  readonly #deps: DownloadsDeps;

  constructor(deps: DownloadsDeps) {
    this.#deps = deps;
  }

  async link(
    args: { readonly folder: FolderPath; readonly path: WorkspaceRelativePath },
    device: string,
  ): Promise<WorkspaceDownloadLink> {
    const at = await followInside(await folderRoot(args.folder), args.path);
    if (!at.info.isFile()) throw invalidFailure(`${args.path} is not a file.`);
    this.#sweep();
    const ticket = randomBytes(24).toString("base64url");
    const name = basename(args.path);
    const mediaType = mediaTypeOf(name);
    const expiresMs = this.#deps.now() + DOWNLOAD_LINK_MS;
    this.#links.set(ticket, {
      device,
      folder: args.folder,
      path: args.path,
      name,
      mediaType,
      expiresMs,
    });
    while (this.#links.size > MAX_LINKS) {
      const oldest = this.#links.keys().next().value;
      if (oldest === undefined) break;
      this.#links.delete(oldest);
    }
    this.#deps.log("workspace_files.download_link", {
      folder: args.folder,
      path: args.path,
      size: String(at.info.size),
      device,
    });
    return {
      path: `${DOWNLOAD_PATH_PREFIX}${ticket}`,
      name,
      size: at.info.size,
      mediaType,
      expiresMs,
    };
  }

  /** A device was removed: the links it asked for lead nowhere. One going on is cut with its next piece. */
  forget(device: string): void {
    for (const [ticket, link] of this.#links)
      if (link.device === device) this.#links.delete(ticket);
  }

  /** The answer to a request for `/download/…`; undefined for any other path. */
  async serve(request: Request, url: URL): Promise<Response | undefined> {
    if (!url.pathname.startsWith(DOWNLOAD_PATH_PREFIX)) return undefined;
    if (request.method !== "GET" && request.method !== "HEAD")
      return plain(405, "Method not allowed", { Allow: "GET, HEAD" });
    const link = this.#links.get(url.pathname.slice(DOWNLOAD_PATH_PREFIX.length));
    if (link === undefined || link.expiresMs <= this.#deps.now())
      return plain(404, "This download link is unknown or has expired: download the file again.");
    let real: string;
    let size: number;
    try {
      const at = await followInside(await folderRoot(link.folder), link.path);
      if (!at.info.isFile()) throw invalidFailure(`${link.path} is not a file.`);
      real = at.real;
      size = at.info.size;
    } catch {
      return plain(410, `${link.name} is no longer in the chat's folder.`);
    }
    const range = byteRange(request.headers.get("range"), size);
    if (range === "unsatisfiable")
      return plain(416, "Range not satisfiable", { "Content-Range": `bytes */${size}` });
    const [start, end] = range ?? [0, size];
    const headers: Record<string, string> = {
      "Content-Type": link.mediaType,
      "Content-Length": String(end - start),
      "Content-Disposition": attachment(link.name),
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    };
    if (range !== null) headers["Content-Range"] = `bytes ${start}-${end - 1}/${size}`;
    const body = request.method === "HEAD" ? null : Bun.file(real).slice(start, end);
    return new Response(body, { status: range === null ? 200 : 206, headers });
  }

  #sweep(): void {
    const now = this.#deps.now();
    for (const [ticket, link] of this.#links) if (link.expiresMs <= now) this.#links.delete(ticket);
  }
}

function plain(status: number, text: string, headers: Record<string, string> = {}): Response {
  return new Response(text, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

/**
 * One `bytes=` range of a file of `size` bytes as [start, end): null for none (or a header this does not take, such
 * as several ranges, which then get the whole file), "unsatisfiable" for one that starts past the end.
 */
export function byteRange(
  header: string | null,
  size: number,
): readonly [number, number] | null | "unsatisfiable" {
  if (header === null) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) return null;
  const [, first = "", last = ""] = match;
  if (first === "" && last === "") return null;
  if (first === "") {
    // The last N bytes.
    const count = Number(last);
    if (count === 0) return "unsatisfiable";
    return [Math.max(0, size - count), size];
  }
  const start = Number(first);
  if (start >= size) return "unsatisfiable";
  const end = last === "" ? size : Math.min(size, Number(last) + 1);
  return end <= start ? null : [start, end];
}

/** `attachment` with the name as is (RFC 6266) and a plain-ASCII stand-in for old readers. */
export function attachment(name: string): string {
  const plainName = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `attachment; filename="${plainName}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}
