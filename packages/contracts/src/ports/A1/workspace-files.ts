import { z } from "zod";
import { definePort } from "../../core/envelope";
import { FolderPath } from "../../core/ids";
import { WorkspaceRelativePath } from "./file-search";

/**
 * The Files panel's port (#2782): a chat folder's files, listed, read, written and watched over the app's socket, so a
 * laptop or a phone sees the files its chats work in. Every path is relative to the call's folder; the server keeps
 * every one inside it (`permission` otherwise). One HTTP route serves file bytes, `/download/<ticket>`, and only for a
 * link a signed-in connection asked for (`downloadLink`): one file, for a few minutes.
 */

/** One app frame is 1 MiB: file bytes cross in chunks of at most 512 KiB, base64. */
export const MAX_FILE_CHUNK_BYTES = 512 * 1024;
/** A directory lists at most this many entries; `truncated` says there were more. */
export const MAX_LIST_ENTRIES = 5000;
/** A connection watches at most this many paths: the expanded directories and the open file. */
export const MAX_WATCHED_PATHS = 64;
/** Where a download link's path starts: `/download/<ticket>`, on the address the app was opened at. */
export const DOWNLOAD_PATH_PREFIX = "/download/";

/** The empty page an HTML file is shown in: it takes the file's text from the app's page around it. */
export const PREVIEW_PATH = "/preview-frame";

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
/** At most one chunk's bytes, base64. */
export const FileChunkBytes = z
  .string()
  .max(Math.ceil(MAX_FILE_CHUNK_BYTES / 3) * 4)
  .regex(BASE64, "bytes must be base64");
export type FileChunkBytes = z.infer<typeof FileChunkBytes>;

/** A file's sha256, lowercase hex. */
export const FileHash = z.string().regex(/^[0-9a-f]{64}$/, "hash must be a sha256 in hex");
export type FileHash = z.infer<typeof FileHash>;

/** An upload's or a trashed item's id, given by the server. */
export const WorkspaceFilesId = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/);
export type WorkspaceFilesId = z.infer<typeof WorkspaceFilesId>;

/** A watched path: a path in the folder, or `""` for the folder itself. */
export const WatchedPath = z.union([z.literal(""), WorkspaceRelativePath]);
export type WatchedPath = z.infer<typeof WatchedPath>;

export const WorkspaceEntryKind = z.enum(["file", "directory", "symlink", "other"]);
export type WorkspaceEntryKind = z.infer<typeof WorkspaceEntryKind>;

/** One entry of a directory. */
export const WorkspaceEntry = z.strictObject({
  /** The entry's own name: one path segment. */
  name: z
    .string()
    .min(1)
    .max(1024)
    .refine(
      (name) => !/[\\/\0]/.test(name) && name !== "." && name !== "..",
      "name must be one path segment",
    ),
  kind: WorkspaceEntryKind,
  size: z.int().nonnegative(),
  modifiedMs: z.number().finite().nonnegative(),
  /** A name a walk skips (`.git`, `node_modules`, caches): left out of a list unless it asks for them. */
  ignored: z.boolean(),
  /** A symlink's target is inside the folder: then it is read, listed and stated through. Symlinks only. */
  targetInside: z.boolean().optional(),
});
export type WorkspaceEntry = z.infer<typeof WorkspaceEntry>;

export const WorkspaceListArgs = z.strictObject({
  folder: FolderPath,
  /** The directory listed; none is the folder itself. */
  path: WorkspaceRelativePath.optional(),
  showIgnored: z.boolean(),
  /**
   * Only the entries whose name holds this text, whatever its case: how a directory past `MAX_LIST_ENTRIES` is
   * reached (#2799).
   */
  match: z.string().min(1).max(200).optional(),
});
export type WorkspaceListArgs = z.infer<typeof WorkspaceListArgs>;

export const WorkspaceListResult = z.strictObject({
  /** Directories first, then by name as people sort them. */
  entries: z.array(WorkspaceEntry).max(MAX_LIST_ENTRIES),
  truncated: z.boolean(),
  /** How many entries the directory holds (that match), listed or not. */
  total: z.int().nonnegative(),
});
export type WorkspaceListResult = z.infer<typeof WorkspaceListResult>;

const PathArgs = z.strictObject({ folder: FolderPath, path: WorkspaceRelativePath });

export const WorkspaceStatResult = z.strictObject({
  kind: WorkspaceEntryKind,
  size: z.int().nonnegative(),
  modifiedMs: z.number().finite().nonnegative(),
  /** The file's sha256, for files up to 50 MiB; null otherwise. */
  hash: FileHash.nullable(),
  /** From the name's extension; `application/octet-stream` when unknown. */
  mediaType: z.string().min(1).max(255),
});
export type WorkspaceStatResult = z.infer<typeof WorkspaceStatResult>;

export const WorkspaceFileOpenArgs = z.strictObject({
  folder: FolderPath,
  path: WorkspaceRelativePath,
  /** A longer file comes as its stat alone, to be read by its parts. */
  most: z.int().min(1).max(MAX_FILE_CHUNK_BYTES),
});
export type WorkspaceFileOpenArgs = z.infer<typeof WorkspaceFileOpenArgs>;

export const WorkspaceFileOpenResult = z.strictObject({
  stat: WorkspaceStatResult,
  /**
   * What the file holds: `text` when it is valid UTF-8 (every byte of it, a byte order mark too), else `bytes`; neither
   * for a longer file, nor for one over 64 KB that no viewer shows.
   */
  text: z.string().optional(),
  bytes: FileChunkBytes.optional(),
});
export type WorkspaceFileOpenResult = z.infer<typeof WorkspaceFileOpenResult>;

export const WorkspaceFileReadArgs = z.strictObject({
  folder: FolderPath,
  path: WorkspaceRelativePath,
  offset: z.int().nonnegative(),
  length: z.int().min(1).max(MAX_FILE_CHUNK_BYTES),
});
export type WorkspaceFileReadArgs = z.infer<typeof WorkspaceFileReadArgs>;

export const WorkspaceFileReadResult = z.strictObject({
  bytes: FileChunkBytes,
  /** The file's size and time when this chunk was read: a reader starts over when they change between chunks. */
  size: z.int().nonnegative(),
  modifiedMs: z.number().finite().nonnegative(),
});
export type WorkspaceFileReadResult = z.infer<typeof WorkspaceFileReadResult>;

export const WorkspaceBeginWriteArgs = z.strictObject({
  folder: FolderPath,
  path: WorkspaceRelativePath,
  /**
   * A hash: the file must still have it when the write commits. `null`: nothing may be there yet. Left out: the file is
   * overwritten whatever it holds, only after the person chose Overwrite.
   */
  expectedHash: FileHash.nullable().optional(),
});
export type WorkspaceBeginWriteArgs = z.infer<typeof WorkspaceBeginWriteArgs>;

export const WorkspaceWriteChunkArgs = z.strictObject({
  uploadId: WorkspaceFilesId,
  /** Where this chunk starts: chunks come in order, each where the last one ended. */
  offset: z.int().nonnegative(),
  bytes: FileChunkBytes,
});
export type WorkspaceWriteChunkArgs = z.infer<typeof WorkspaceWriteChunkArgs>;

export const WorkspaceMoveArgs = z.strictObject({
  folder: FolderPath,
  from: WorkspaceRelativePath,
  to: WorkspaceRelativePath,
});
export type WorkspaceMoveArgs = z.infer<typeof WorkspaceMoveArgs>;

export const WorkspaceWatchArgs = z.strictObject({
  folder: FolderPath,
  /** Replaces this connection's watched paths; ends with the connection. */
  paths: z.array(WatchedPath).max(MAX_WATCHED_PATHS),
});
export type WorkspaceWatchArgs = z.infer<typeof WorkspaceWatchArgs>;

/** Something in a watched path changed on disk, by anyone. */
export const WorkspaceFileChanged = z.strictObject({
  folder: FolderPath,
  path: WorkspaceRelativePath,
  change: z.enum(["created", "modified", "deleted"]),
});
export type WorkspaceFileChanged = z.infer<typeof WorkspaceFileChanged>;

/**
 * A file's download link: GET `path` on the app's own address while `expiresMs` is ahead, and the file streams, with its
 * size, its name as an attachment and byte ranges, so a browser's, the desktop app's or the phone's own downloader shows
 * progress and can stop and resume.
 */
export const WorkspaceDownloadLink = z.strictObject({
  path: z.string().regex(/^\/download\/[A-Za-z0-9_-]{32}$/, "path must be a download path"),
  name: z.string().min(1).max(255),
  size: z.int().nonnegative(),
  mediaType: z.string().min(1).max(255),
  /** When the link stops working, in milliseconds since 1970. */
  expiresMs: z.number().finite().nonnegative(),
});
export type WorkspaceDownloadLink = z.infer<typeof WorkspaceDownloadLink>;

/**
 * The files that open as pages, by the end of their names: Office files, of a workbook each sheet as one page, and TIFF
 * pictures, which no browser but Safari draws and which may hold several (a scan, a fax).
 */
export const SHEET_ENDINGS = ["xls", "xlsx", "xlsm", "ods"] as const;
export const TIFF_ENDINGS = ["tif", "tiff"] as const;
export const PAGES_ENDINGS = [
  ...["doc", "docx", "odt", "rtf", "ppt", "pptx", "odp"],
  ...SHEET_ENDINGS,
  ...TIFF_ENDINGS,
] as const;

/** Such a file's pages as the server keeps them: made of these bytes by that maker, so a changed file has others. */
export const WorkspacePagesId = z.string().regex(/^[0-9a-f]{64}-[0-9a-f]{8}$/);
export type WorkspacePagesId = z.infer<typeof WorkspacePagesId>;

export const WorkspacePagesResult = z.discriminatedUnion("state", [
  /** A PDF, read by its parts (`readPages`). */
  z.strictObject({
    state: z.literal("ready"),
    pages: WorkspacePagesId,
    size: z.int().positive(),
  }),
  z.strictObject({
    state: z.literal("failed"),
    /** LibreOffice could not read it; it took longer than a minute; the file is over 50 MB. */
    reason: z.enum(["unreadable", "too_long", "too_large"]),
  }),
  /** The server's computer has no LibreOffice, or not what shuts it in (bubblewrap, on Linux). */
  z.strictObject({ state: z.literal("missing"), program: z.enum(["office", "wall"]) }),
]);
export type WorkspacePagesResult = z.infer<typeof WorkspacePagesResult>;

/** The archives whose names the panel lists, by the end of theirs. */
export const ARCHIVE_ENDINGS = ["zip", "tar", "tar.gz", "tgz"] as const;
/** As many names as one answer lists. */
export const MAX_ARCHIVE_ENTRIES = 10_000;

export const WorkspaceArchiveEntry = z.strictObject({
  /** As the archive has it, with `/` between folders and after one's own name: only to be read, never a path to open. */
  path: z.string().min(1).max(1_000),
  size: z.int().nonnegative(),
  modifiedMs: z.int().positive().optional(),
  directory: z.literal(true).optional(),
});
export type WorkspaceArchiveEntry = z.infer<typeof WorkspaceArchiveEntry>;

export const WorkspaceArchiveResult = z.discriminatedUnion("state", [
  z.strictObject({
    state: z.literal("listed"),
    entries: z.array(WorkspaceArchiveEntry).max(MAX_ARCHIVE_ENTRIES),
    /** It holds more than these: too many names, or too long a file to read through. */
    more: z.boolean(),
  }),
  /** It is no such archive, or a part of it is missing. */
  z.strictObject({ state: z.literal("damaged") }),
]);
export type WorkspaceArchiveResult = z.infer<typeof WorkspaceArchiveResult>;

/** The pictures whose size one call asks about. */
export const MAX_SIZED_PICTURES = 100;

export const WorkspacePictureSizesArgs = z.strictObject({
  folder: FolderPath,
  paths: z.array(WorkspaceRelativePath).min(1).max(MAX_SIZED_PICTURES),
});
export type WorkspacePictureSizesArgs = z.infer<typeof WorkspacePictureSizesArgs>;

/** A picture's size in its own pixels, as it is shown: a photo on its side stands up. */
export const PictureSize = z.strictObject({
  width: z.int().positive(),
  height: z.int().positive(),
});
export type PictureSize = z.infer<typeof PictureSize>;

export const WorkspacePictureSizesResult = z.strictObject({
  /** In the order asked; null for a file that is not there, or whose kind does not tell. */
  sizes: z.array(PictureSize.nullable()).max(MAX_SIZED_PICTURES),
});
export type WorkspacePictureSizesResult = z.infer<typeof WorkspacePictureSizesResult>;

export const WorkspacePagesReadArgs = z.strictObject({
  pages: WorkspacePagesId,
  offset: z.int().nonnegative(),
  length: z.int().min(1).max(MAX_FILE_CHUNK_BYTES),
});
export type WorkspacePagesReadArgs = z.infer<typeof WorkspacePagesReadArgs>;

const EMPTY = z.strictObject({});
const CAPABILITY = "host.workspace-files";

export const WorkspaceFilesPort = definePort({
  name: "A1.workspaceFiles",
  methods: {
    list: { args: WorkspaceListArgs, result: WorkspaceListResult, capability: CAPABILITY },
    stat: { args: PathArgs, result: WorkspaceStatResult, capability: CAPABILITY },
    /**
     * A file's stat with what it holds, when it is at most `most` bytes (`host.file-open`): opening a file took a round
     * trip for each of the two, and base64 made a text's answer half as long again.
     */
    open: { args: WorkspaceFileOpenArgs, result: WorkspaceFileOpenResult, capability: CAPABILITY },
    read: { args: WorkspaceFileReadArgs, result: WorkspaceFileReadResult, capability: CAPABILITY },
    /** An Office file or a TIFF as the pages of a PDF (`host.file-pages`): made with LibreOffice, or kept from the last time. */
    pages: { args: PathArgs, result: WorkspacePagesResult, capability: CAPABILITY },
    /** The names inside a ZIP, TAR or TAR.GZ (`host.file-archives`). */
    archive: { args: PathArgs, result: WorkspaceArchiveResult, capability: CAPABILITY },
    /**
     * How large pictures are (`host.picture-sizes`), for the text that shows them: each has its height before it comes,
     * and the text around it stays where it is.
     */
    pictureSizes: {
      args: WorkspacePictureSizesArgs,
      result: WorkspacePictureSizesResult,
      capability: CAPABILITY,
    },
    readPages: {
      args: WorkspacePagesReadArgs,
      result: z.strictObject({ bytes: FileChunkBytes }),
      capability: CAPABILITY,
    },
    downloadLink: { args: PathArgs, result: WorkspaceDownloadLink, capability: CAPABILITY },
    beginWrite: {
      args: WorkspaceBeginWriteArgs,
      result: z.strictObject({ uploadId: WorkspaceFilesId }),
      capability: CAPABILITY,
    },
    writeChunk: {
      args: WorkspaceWriteChunkArgs,
      result: z.strictObject({ received: z.int().nonnegative() }),
      capability: CAPABILITY,
    },
    commit: {
      args: z.strictObject({ uploadId: WorkspaceFilesId }),
      result: z.strictObject({ hash: FileHash }),
      capability: CAPABILITY,
    },
    createDirectory: { args: PathArgs, result: EMPTY, capability: CAPABILITY },
    move: { args: WorkspaceMoveArgs, result: EMPTY, capability: CAPABILITY },
    trash: {
      args: PathArgs,
      result: z.strictObject({ trashId: WorkspaceFilesId }),
      capability: CAPABILITY,
    },
    restore: {
      args: z.strictObject({ trashId: WorkspaceFilesId }),
      result: z.strictObject({ folder: FolderPath, path: WorkspaceRelativePath }),
      capability: CAPABILITY,
    },
    watch: { args: WorkspaceWatchArgs, result: EMPTY, capability: CAPABILITY },
  },
  events: {
    changed: { payload: WorkspaceFileChanged, capability: CAPABILITY },
  },
});
