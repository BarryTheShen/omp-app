import { createHash, randomUUID } from "node:crypto";
import { constants, createWriteStream, type Stats } from "node:fs";
import {
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import {
  type FolderPath,
  PAGES_ENDINGS,
  SHEET_ENDINGS,
  TIFF_ENDINGS,
  type WorkspacePagesId,
  type WorkspacePagesReadArgs,
  type WorkspacePagesResult,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import { OFFICE_OUT, officeWallArguments } from "../../../agents/wall/bwrap";
import { whyNoWall } from "../../../agents/wall/check";
import { removeTree } from "../fs/remove-tree";
import { folderRoot, followInside, invalidFailure, isInside, notFoundFailure } from "./paths";
import { hashFile, MAX_HASHED_BYTES, openFile } from "./read";
import type { WorkspaceFilesLog } from "./write";

/** How long LibreOffice may take over one file. */
export const PAGES_MS = 60_000;
/** Kept pages together take at most this; the ones not looked at for longest go first, and any after 30 days. */
export const PAGES_KEPT_BYTES = 300_000_000;
export const PAGES_KEPT_MS = 30 * 24 * 60 * 60_000;
/** Goes up when the way the pages are made changes: the ones made before are made anew. */
const MAKING = 1;

/** What one program behind the wall may take: processor seconds, bytes of a file it writes, bytes of memory; no core. */
const LIMITS = ["--cpu=60", "--fsize=200000000", "--as=2000000000", "--core=0"] as const;
/** The signal that ends it at a limit or at its time, as `bwrap` hands it on. */
const KILLED = 128 + 9;

const ALL: readonly string[] = PAGES_ENDINGS;
const SHEETS: readonly string[] = SHEET_ENDINGS;
const TIFFS: readonly string[] = TIFF_ENDINGS;

/** No macro runs, whatever the document asks for. */
const SETTINGS = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop></item>
</oor:items>
`;

/** A workbook's PDF names each sheet in its outline; `whole` makes each sheet one page, as wide and tall as it is. */
const sheetsFilter = (whole: boolean): string =>
  `pdf:calc_pdf_Export:${JSON.stringify({
    ExportBookmarks: { type: "boolean", value: "true" },
    ...(whole ? { SinglePageSheets: { type: "boolean", value: "true" } } : {}),
  })}`;
/** How a PDF says that a page is larger than the 14,400 points one may have: LibreOffice's units are larger there. */
const OVERSIZED = "/UserUnit";

/** A TIFF is read as one, or not at all: LibreOffice took a file it did not know for a text, and made pages of its bytes. */
const AS_TIFF = "--infilter=TIF - Tag Image File";

interface Maker {
  readonly program: string;
  /** What the program and its fonts are read from, beside the system's own. */
  readonly reads: readonly (readonly [from: string, to: string])[];
  /** Other pages come of the same bytes by another program, other fonts, or as a file of another kind. */
  readonly version: string;
}

export interface WorkspacePagesDeps {
  /** The app's data folder: pages are kept in `pages/`, and made in `pages-making/<id>/`. */
  readonly dataDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly now: () => number;
  readonly log: WorkspaceFilesLog;
  /** How long one file may take; the tests' is shorter. */
  readonly within?: number;
}

/**
 * Office files and TIFFs as pages: LibreOffice makes a PDF of one, which the panel's PDF viewer shows. It runs behind the wall
 * (`officeWallArguments`) over a copy with a name of the app's own, one file at a time; two devices that ask for the same
 * file wait for the same pages. They are kept by what the file held, so a file that did not change is there at once.
 */
export class WorkspacePages {
  readonly #deps: WorkspacePagesDeps;
  /** Pages being made, by their id. */
  readonly #coming = new Map<WorkspacePagesId, Promise<WorkspacePagesResult>>();
  /** Settles once the last one asked for is made. */
  #last: Promise<unknown> = Promise.resolve();

  constructor(deps: WorkspacePagesDeps) {
    this.#deps = deps;
  }

  get #kept(): string {
    return join(this.#deps.dataDir, "pages");
  }

  get #making(): string {
    return join(this.#deps.dataDir, "pages-making");
  }

  #fileOf(pages: WorkspacePagesId): string {
    return join(this.#kept, `${pages}.pdf`);
  }

  async of(args: {
    readonly folder: FolderPath;
    readonly path: WorkspaceRelativePath;
  }): Promise<WorkspacePagesResult> {
    const ending = extname(args.path).slice(1).toLowerCase();
    if (!ALL.includes(ending)) throw invalidFailure(`${args.path} cannot be displayed as pages.`);
    const at = await followInside(await folderRoot(args.folder), args.path);
    if (!at.info.isFile()) throw invalidFailure(`${args.path} is not a file.`);
    if (process.platform !== "linux") return { state: "missing", program: "wall" };
    const maker = await this.#maker(ending);
    if (maker === null) return { state: "missing", program: "office" };
    if (at.info.size > MAX_HASHED_BYTES) return { state: "failed", reason: "too_large" };
    const id = idOf(await hashFile(at.real, args.path), maker);
    const kept = await this.#ready(id);
    if (kept !== null) return kept;
    let coming = this.#coming.get(id);
    if (coming === undefined) {
      const made = this.#last.then(() => this.#make(at.real, args.path, ending, maker));
      coming = made.finally(() => this.#coming.delete(id));
      this.#coming.set(id, coming);
      this.#last = made.catch(() => undefined);
    }
    return coming;
  }

  async read(args: WorkspacePagesReadArgs): Promise<{ bytes: string }> {
    const file = Bun.file(this.#fileOf(args.pages));
    if (!(await file.exists())) throw notFoundFailure("These pages are no longer available.");
    const part = await file.slice(args.offset, args.offset + args.length).arrayBuffer();
    return { bytes: Buffer.from(part).toString("base64") };
  }

  /** Lets go of kept pages past their time or room, and of what a server that ended was making. */
  async sweep(): Promise<void> {
    const now = this.#deps.now();
    const files: { readonly path: string; readonly info: Stats }[] = [];
    for (const [folder, name] of [
      ...(await namesIn(this.#kept)).map((name) => [this.#kept, name] as const),
      ...(await namesIn(this.#making)).map((name) => [this.#making, name] as const),
    ]) {
      const path = join(folder, name);
      const info = await stat(path).catch(() => null);
      if (info === null) continue;
      if (folder === this.#kept) files.push({ path, info });
      // A job takes a minute; its folder is an hour old only when nobody is at it.
      else if (now - info.mtimeMs > 60 * 60_000) await removeTree(path);
    }
    let held = 0;
    for (const { path, info } of files.sort((a, b) => b.info.mtimeMs - a.info.mtimeMs)) {
      held += info.size;
      if (held > PAGES_KEPT_BYTES || now - info.mtimeMs > PAGES_KEPT_MS) await removeTree(path);
    }
  }

  /** The kept pages, marked as looked at now; null when there are none. */
  async #ready(pages: WorkspacePagesId): Promise<WorkspacePagesResult | null> {
    const path = this.#fileOf(pages);
    const info = await stat(path).catch(() => null);
    if (info === null) return null;
    const now = new Date(this.#deps.now());
    await utimes(path, now, now);
    return { state: "ready", pages, size: info.size };
  }

  /** LibreOffice as it is on this computer now, for files of one ending; null when there is none. */
  async #maker(ending: string): Promise<Maker | null> {
    const { env } = this.#deps;
    const named = env.OMP_APP_OFFICE || Bun.which("soffice", { PATH: env.PATH ?? "" });
    if (!named) return null;
    const program = await realpath(named).catch(() => null);
    if (program === null) return null;
    const home = dirname(program);
    const installed = basename(home) === "program" ? dirname(home) : null;
    // Its own folder is `<where it is installed>/program`. A lone script of another kind would open what lies around it.
    if (installed === null && !["/usr", "/nix"].some((system) => isInside(system, program)))
      return null;
    const fonts = env.OMP_APP_FONTS
      ? await realpath(env.OMP_APP_FONTS).catch(() => undefined)
      : undefined;
    const parts = await Promise.all(
      [program, ...(fonts === undefined ? [] : [fonts])].map(async (path) => [
        path,
        (await stat(path)).mtimeMs,
      ]),
    );
    return {
      program,
      reads: [
        ...(installed === null ? [] : [[installed, installed] as const]),
        ...(fonts === undefined ? [] : [[fonts, "/tmp/.fonts"] as const]),
      ],
      version: createHash("sha256")
        .update(JSON.stringify([MAKING, ending, parts]))
        .digest("hex")
        .slice(0, 8),
    };
  }

  async #make(
    real: string,
    path: WorkspaceRelativePath,
    ending: string,
    maker: Maker,
  ): Promise<WorkspacePagesResult> {
    const { env, log, within = PAGES_MS } = this.#deps;
    const [bwrap, prlimit] = ["bwrap", "prlimit"].map((name) =>
      Bun.which(name, { PATH: env.PATH ?? "" }),
    );
    if (!bwrap || !prlimit || (await whyNoWall(bwrap)) !== null)
      return { state: "missing", program: "wall" };
    const work = join(this.#making, randomUUID());
    const out = join(work, "out");
    await mkdir(out, { recursive: true, mode: 0o700 });
    const began = performance.now();
    try {
      // A copy: the file may change while it is read, and the pages are kept as those of what the copy holds.
      const copy = join(work, `source.${ending}`);
      const { handle } = await openFile(real, path);
      await pipeline(
        handle.createReadStream({ end: MAX_HASHED_BYTES }),
        createWriteStream(copy, { mode: 0o600 }),
      );
      const settings = join(work, "settings.xcu");
      await writeFile(settings, SETTINGS, { mode: 0o600 });
      const inside = `/in/source.${ending}`;
      const wall = officeWallArguments({
        reads: [
          ...maker.reads,
          [settings, "/tmp/profile/user/registrymodifications.xcu"],
          [copy, inside],
        ],
        out,
      });
      const convert = async (filter: string): Promise<"made" | "unreadable" | "too_long"> => {
        const child = Bun.spawn(
          [
            ...[prlimit, ...LIMITS, bwrap, ...wall, "--", maker.program],
            ...["--headless", "--nologo", "--nodefault", "--nofirststartwizard", "--norestore"],
            "-env:UserInstallation=file:///tmp/profile",
            ...(TIFFS.includes(ending) ? [AS_TIFF] : []),
            ...["--convert-to", filter],
            ...["--outdir", OFFICE_OUT, inside],
          ],
          { cwd: work, env: {}, stdin: "ignore", stdout: "ignore", stderr: "ignore" },
        );
        // The wall goes with `bwrap`, and everything behind it with the wall.
        const timer = setTimeout(
          () => child.kill("SIGKILL"),
          Math.max(0, within - (performance.now() - began)),
        );
        const code = await child.exited;
        clearTimeout(timer);
        if (child.signalCode !== null || code === KILLED) return "too_long";
        return code === 0 ? "made" : "unreadable";
      };
      const sheets = SHEETS.includes(ending);
      const pdf = join(out, "source.pdf");
      let how = await convert(sheets ? sheetsFilter(true) : "pdf");
      let made = how === "made" ? await pdfAt(pdf) : null;
      // A page has an end: a sheet that is longer comes on as many as it takes.
      if (sheets && made !== null && (await readFile(pdf)).includes(OVERSIZED)) {
        how = await convert(sheetsFilter(false));
        made = how === "made" ? await pdfAt(pdf) : null;
      }
      const ms = String(Math.round(performance.now() - began));
      log("workspace_files.pages", { path, how: made === null ? how : "ready", ms });
      if (made === null)
        return { state: "failed", reason: how === "too_long" ? how : "unreadable" };
      const id = idOf(await hashFile(copy, path), maker);
      await mkdir(this.#kept, { recursive: true, mode: 0o700 });
      await rename(pdf, this.#fileOf(id));
      await this.sweep();
      return { state: "ready", pages: id, size: made.size };
    } finally {
      await removeTree(work);
    }
  }
}

const idOf = (hash: string, maker: Maker): WorkspacePagesId => `${hash}-${maker.version}`;

const namesIn = (folder: string): Promise<string[]> => readdir(folder).catch(() => []);

/** What was left at `path`, made private, if it is a PDF: never what a link there leads to, nor a pipe waited on. */
async function pdfAt(path: string): Promise<Stats | null> {
  const how = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const handle = await open(path, how).catch(() => null);
  if (handle === null) return null;
  try {
    const info = await handle.stat();
    if (!info.isFile()) return null;
    const { buffer } = await handle.read(Buffer.alloc(5), 0, 5, 0);
    if (buffer.toString("latin1") !== "%PDF-") return null;
    await handle.chmod(0o600);
    return info;
  } finally {
    await handle.close();
  }
}
