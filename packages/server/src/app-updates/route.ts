/**
 * The iPhone app's updates over the air: its JavaScript bundle and assets, served to the app's `expo-updates` by the
 * Expo Updates protocol (version 1, https://docs.expo.dev/technical-specs/expo-updates-1/), so a change that needs no new
 * native code reaches the phone without an install.
 *
 * - Only a paired device is answered: the app sends its key in `omp-device-key`, and the manifest tells it to send the
 *   same with each asset.
 * - The manifest is signed with the server's own key (RSA-SHA256, key id `main`) when the app expects a signature, which
 *   the app's build does: it refuses an update that is not signed by the key its certificate names.
 * - An update is published on the server's own computer, by copying an export into the folder (no upload over the
 *   network): `<dir>/<runtime version>/<published at, ms>/` with `metadata.json`, `expoConfig.json` and the files
 *   `metadata.json` names. The newest folder for the app's runtime version is served.
 * - The bundle goes as a binary patch when the publish made one from the update the app runs (`patches/<its id>.bsdiff`,
 *   expo-updates' bsdiff support): a few hundred KB in place of a 3 MB download.
 */
import { createHash, createSign, randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export const APP_UPDATES_PREFIX = "/app-updates/";
const MANIFEST_PATH = `${APP_UPDATES_PREFIX}manifest`;
const ASSETS_PREFIX = `${APP_UPDATES_PREFIX}assets/`;
/** The header the app sends its device key in, to the manifest and to each asset. */
export const DEVICE_KEY_HEADER = "omp-device-key";
/** A runtime version (a fingerprint hash, or a version) or a published-at folder: no separators, no dots first. */
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const PUBLISHED = /^\d{1,16}$/;
const UPDATE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface AppUpdatesOptions {
  /** Where updates are kept, and the signing key (`signing/private-key.pem`). */
  readonly dir: string;
  /** The paired device a key belongs to, or undefined. */
  readonly deviceForKey: (key: string) => string | undefined;
  /** The address the app reached the server at (`https://host`), for the assets' URLs. */
  readonly origin: (request: Request) => string;
  /**
   * Each file's sending, once it ends: how much of it went before the app finished reading or went away. An app that
   * reports "Asset download response was empty" (its download broke off after the answer began, 2026-12-12) shows
   * here as a file sent in part, or as no line at all when its request never came.
   */
  readonly log?: (
    event: string,
    fields: Readonly<Record<string, string | number | boolean>>,
  ) => void;
}

interface Metadata {
  readonly fileMetadata: Readonly<
    Record<
      string,
      { readonly bundle: string; readonly assets: readonly { path: string; ext: string }[] }
    >
  >;
}

interface Asset {
  readonly hash: string;
  readonly key: string;
  readonly fileExtension: string;
  readonly contentType: string;
  readonly url: string;
}

const NO_STORE = { "Cache-Control": "private, max-age=0" } as const;

const json = (status: number, value: unknown): Response =>
  Response.json(value, { status, headers: NO_STORE });

/** An Expo Structured Field Value dictionary of strings (`sig="…", keyid="main"`); base64 holds no quote or backslash. */
const sfvDictionary = (entries: Readonly<Record<string, string>>): string =>
  Object.entries(entries)
    .map(([name, value]) => `${name}="${value}"`)
    .join(", ");

/** The UUID form the protocol wants of a SHA-256 hash in hex: its first 32 digits, grouped. */
const uuidOf = (hex: string): string =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;

const base64Url = (bytes: Buffer): string =>
  bytes.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** One `multipart/mixed` body of JSON parts, as the protocol sends a manifest or a directive. */
function multipart(
  parts: readonly { name: string; body: string; headers?: Readonly<Record<string, string>> }[],
): Response {
  const boundary = `omp-${randomBytes(12).toString("hex")}`;
  const text = parts
    .map(({ name, body, headers }) =>
      [
        `--${boundary}`,
        `Content-Disposition: form-data; name="${name}"`,
        "Content-Type: application/json; charset=utf-8",
        ...Object.entries(headers ?? {}).map(([header, value]) => `${header}: ${value}`),
        "",
        body,
      ].join("\r\n"),
    )
    .join("\r\n");
  return new Response(`${text}\r\n--${boundary}--\r\n`, {
    status: 200,
    headers: {
      ...NO_STORE,
      "expo-protocol-version": "1",
      "expo-sfv-version": "0",
      "Content-Type": `multipart/mixed; boundary=${boundary}`,
    },
  });
}

/** The published folders for a runtime version, newest first. */
async function publishedUpdates(dir: string, runtime: string): Promise<readonly string[]> {
  const names = await readdir(join(dir, runtime)).catch(() => [] as string[]);
  return names.filter((name) => PUBLISHED.test(name)).sort((a, b) => Number(b) - Number(a));
}

/**
 * The updates the app says failed to launch on it (`Expo-Recent-Failed-Update-IDs`, a structured-field list of
 * strings: `"id", "id"`), lowercased; such an update is never offered to it again.
 */
const failedUpdateIds = (request: Request): ReadonlySet<string> =>
  new Set(
    [...(request.headers.get("expo-recent-failed-update-ids") ?? "").matchAll(/"([^"\\]*)"/g)].map(
      (match) => (match[1] ?? "").toLowerCase(),
    ),
  );

async function readMetadata(folder: string): Promise<{ raw: Buffer; metadata: Metadata }> {
  const raw = await readFile(join(folder, "metadata.json"));
  return { raw, metadata: JSON.parse(raw.toString("utf8")) as Metadata };
}

/** The files an update's metadata names for a platform: its bundle and its assets. */
function namedFiles(metadata: Metadata, platform: string): readonly string[] | undefined {
  const files = metadata.fileMetadata[platform];
  if (files === undefined) return undefined;
  return [files.bundle, ...files.assets.map((asset) => asset.path)];
}

/** Each asset's hashes, kept per file: an update's files never change once published. */
const hashes = new Map<string, { sha256: string; md5: string }>();

async function assetOf(
  folder: string,
  file: string,
  launch: boolean,
  extension: string,
  url: string,
): Promise<Asset> {
  const path = join(folder, file);
  let known = hashes.get(path);
  if (known === undefined) {
    const bytes = await readFile(path);
    known = {
      sha256: base64Url(createHash("sha256").update(bytes).digest()),
      md5: createHash("md5").update(bytes).digest("hex"),
    };
    hashes.set(path, known);
  }
  return {
    hash: known.sha256,
    key: known.md5,
    fileExtension: launch ? ".bundle" : `.${extension}`,
    contentType: launch ? "application/javascript" : Bun.file(path).type,
    url,
  };
}

/** The signature header for a part, when the app asked for one; an error when the server holds no key. */
async function signatureOf(
  dir: string,
  request: Request,
  body: string,
): Promise<Readonly<Record<string, string>> | Response> {
  if (!request.headers.has("expo-expect-signature")) return {};
  const key = await readFile(join(dir, "signing", "private-key.pem"), "utf8").catch(
    () => undefined,
  );
  if (key === undefined)
    return json(500, { error: "This server has no key to sign updates with." });
  const sig = createSign("RSA-SHA256").update(body, "utf8").sign(key, "base64");
  return { "expo-signature": sfvDictionary({ sig, keyid: "main" }) };
}

async function directive(dir: string, request: Request, type: string): Promise<Response> {
  const body = JSON.stringify({ type });
  const signed = await signatureOf(dir, request, body);
  if (signed instanceof Response) return signed;
  return multipart([{ name: "directive", body, headers: signed }]);
}

async function manifest(
  request: Request,
  options: AppUpdatesOptions,
  key: string,
): Promise<Response> {
  if (request.headers.get("expo-protocol-version") !== "1")
    return json(400, { error: "Only version 1 of the Expo Updates protocol is served." });
  const platform = request.headers.get("expo-platform") ?? "";
  if (platform !== "ios" && platform !== "android")
    return json(400, { error: "Unsupported platform." });
  const runtime = request.headers.get("expo-runtime-version") ?? "";
  if (!NAME.test(runtime)) return json(400, { error: "No valid runtime version." });
  // Each check and what it got: a phone that never downloads an update shows here whether it asks, for which build,
  // and why it was told none (Dec 21: no download for 9 hours while five updates waited for its build).
  const current = request.headers.get("expo-current-update-id") ?? "";
  const answered = (answer: string, extra: Record<string, unknown> = {}): void =>
    options.log?.("app-updates.check", {
      platform,
      runtime: runtime.slice(0, 12),
      current: current.slice(0, 8),
      answer,
      ...extra,
    });

  // The newest update that has not failed to launch on this app: one that crashed it is skipped, so the app is not
  // told an update is waiting that it will never run (its crash rollback keeps it on the one before).
  const failed = failedUpdateIds(request);
  let chosen: { published: string; metadata: Metadata; id: string } | undefined;
  for (const published of await publishedUpdates(options.dir, runtime)) {
    const { raw, metadata } = await readMetadata(join(options.dir, runtime, published));
    const id = uuidOf(createHash("sha256").update(raw).digest("hex"));
    if (failed.has(id)) continue;
    chosen = { published, metadata, id };
    break;
  }
  if (chosen === undefined) {
    answered("none", { why: failed.size > 0 ? "all-failed" : "none-published" });
    return directive(options.dir, request, "noUpdateAvailable");
  }
  const { published, metadata, id } = chosen;
  const folder = join(options.dir, runtime, published);
  const files = metadata.fileMetadata[platform];
  if (files === undefined) {
    answered("none", { why: "no-platform" });
    return directive(options.dir, request, "noUpdateAvailable");
  }
  if (current === id) {
    answered("none", { why: "has-newest" });
    return directive(options.dir, request, "noUpdateAvailable");
  }
  answered("update", { update: id.slice(0, 8), published });

  const base = `${options.origin(request)}${ASSETS_PREFIX}${runtime}/${published}/`;
  const urlOf = (file: string): string =>
    `${base}${file.split("/").map(encodeURIComponent).join("/")}`;
  const expoClient = JSON.parse(await readFile(join(folder, "expoConfig.json"), "utf8")) as unknown;
  const launchAsset = await assetOf(folder, files.bundle, true, "", urlOf(files.bundle));
  const assets = await Promise.all(
    files.assets.map((each) => assetOf(folder, each.path, false, each.ext, urlOf(each.path))),
  );
  const body = JSON.stringify({
    id,
    createdAt: new Date(Number(published)).toISOString(),
    runtimeVersion: runtime,
    launchAsset,
    assets,
    metadata: {},
    extra: { expoClient },
  });
  const signed = await signatureOf(options.dir, request, body);
  if (signed instanceof Response) return signed;
  const assetRequestHeaders = Object.fromEntries(
    [launchAsset, ...assets].map((each) => [each.key, { [DEVICE_KEY_HEADER]: key }]),
  );
  return multipart([
    { name: "manifest", body, headers: signed },
    { name: "extensions", body: JSON.stringify({ assetRequestHeaders }) },
  ]);
}

/** Already compressed: an image is sent as it is. */
const PACKED = new Set(["png", "jpg", "jpeg", "gif", "webp"]);
/** Files sent gzipped, by path: an update's files never change, so each is compressed once; the newest few are kept. */
const gzipped = new Map<string, Uint8Array>();
const GZIPPED_MOST = 16;

async function gzipOf(path: string): Promise<Uint8Array> {
  const kept = gzipped.get(path);
  if (kept !== undefined) return kept;
  const packed = Bun.gzipSync(new Uint8Array(await Bun.file(path).arrayBuffer()), { level: 9 });
  const oldest = gzipped.keys().next();
  if (gzipped.size >= GZIPPED_MOST && oldest.done !== true) gzipped.delete(oldest.value);
  gzipped.set(path, packed);
  return packed;
}

/**
 * The patch to the bundle from the update the app runs, when it asks for one (`A-IM: bsdiff`, its running update in
 * `Expo-Current-Update-ID`) and the publish made one from that update: `patches/<id>.bsdiff` in the update's folder.
 */
async function patchFor(
  request: Request,
  folder: string,
): Promise<{ base: string; bytes: Uint8Array } | undefined> {
  if (!/\bbsdiff\b/i.test(request.headers.get("a-im") ?? "")) return undefined;
  const base = (request.headers.get("expo-current-update-id") ?? "").toLowerCase();
  if (!UPDATE_ID.test(base)) return undefined;
  const patch = Bun.file(join(folder, "patches", `${base}.bsdiff`));
  if (!(await patch.exists())) return undefined;
  return { base, bytes: new Uint8Array(await patch.arrayBuffer()) };
}

/**
 * One file of a published update, only one its metadata names: `assets/<runtime>/<published>/<file…>`. The bundle goes
 * as a patch from the update the app runs when there is one (status 226, `IM: bsdiff`, the base's id in
 * `Expo-Base-Update-ID`, as expo-updates checks): 300–700 KB where the whole bundle is 3 MB compressed. Otherwise
 * compressed when the app accepts it (as expo-updates does) and the file is not an image: with Brotli from the
 * `<file>.br` the publish wrote beside it (21% smaller than gzip over an update's largest files, too slow to make per
 * request: 16 s for the bundle), else gzipped here (the bundle to about 40%). It matters on a slow relayed connection,
 * where an update's largest files did not get through in one go (a phone on a cross-border link, Dec 20).
 */
async function asset(
  request: Request,
  pathname: string,
  options: AppUpdatesOptions,
): Promise<Response> {
  const [runtime, published, ...rest] = pathname.slice(ASSETS_PREFIX.length).split("/");
  if (
    runtime === undefined ||
    published === undefined ||
    !NAME.test(runtime) ||
    !PUBLISHED.test(published)
  )
    return json(404, { error: "No such update." });
  let file: string;
  try {
    file = rest.map(decodeURIComponent).join("/");
  } catch {
    return json(400, { error: "Bad path." });
  }
  if (file.split("/").some((part) => part === "" || part === "." || part === ".."))
    return json(400, { error: "Bad path." });
  const folder = join(options.dir, runtime, published);
  const read = await readMetadata(folder).catch(() => undefined);
  if (read === undefined) return json(404, { error: "No such update." });
  const named = Object.keys(read.metadata.fileMetadata).some((platform) =>
    namedFiles(read.metadata, platform)?.includes(file),
  );
  if (!named) return json(404, { error: "No such file in this update." });
  const platforms = Object.values(read.metadata.fileMetadata);
  const isBundle = platforms.some((files) => files.bundle === file);
  const ext =
    platforms.flatMap((files) => files.assets).find((each) => each.path === file)?.ext ?? "";
  const headers: Record<string, string> = {
    "Cache-Control": "private, max-age=31536000, immutable",
    // The bundle's answer depends on the update the app runs too (a patch from it, or the whole file).
    Vary: isBundle ? "Accept-Encoding, A-IM, Expo-Current-Update-ID" : "Accept-Encoding",
    ...(isBundle ? { "Content-Type": "application/javascript" } : {}),
  };
  const patch = isBundle ? await patchFor(request, folder) : undefined;
  const accepted = request.headers.get("accept-encoding") ?? "";
  const compressible = !PACKED.has(ext.toLowerCase());
  const path = join(folder, file);
  const brotli = Bun.file(`${path}.br`);
  const encoding =
    patch !== undefined
      ? null
      : compressible && /\bbr\b/i.test(accepted) && (await brotli.exists())
        ? "br"
        : compressible && /\bgzip\b/i.test(accepted)
          ? "gzip"
          : null;
  const bytes =
    patch !== undefined
      ? patch.bytes
      : encoding === "br"
        ? new Uint8Array(await brotli.arrayBuffer())
        : encoding === "gzip"
          ? await gzipOf(path)
          : new Uint8Array(await Bun.file(path).arrayBuffer());
  const sent = {
    ...headers,
    ...(patch === undefined
      ? {}
      : {
          // A patch fits only the app that runs its base: never a cached answer for another.
          "Cache-Control": "private, no-store",
          "Content-Type": "application/octet-stream",
          IM: "bsdiff",
          "Expo-Base-Update-ID": patch.base,
        }),
    ...(encoding === null ? {} : { "Content-Encoding": encoding }),
    "Content-Length": String(bytes.byteLength),
  };
  const status = patch === undefined ? 200 : 226;
  if (options.log === undefined) return new Response(bytes, { status, headers: sent });
  const log = options.log;
  const started = Date.now();
  const fields = {
    update: published,
    file: file.split("/").at(-1) ?? file,
    encoding: patch === undefined ? (encoding ?? "none") : "bsdiff",
    ...(patch === undefined ? {} : { base: patch.base }),
    total: bytes.byteLength,
  };
  return new Response(
    watchedBody(bytes, (gone, whole) =>
      log("app-updates.asset", {
        ...fields,
        sent: gone,
        whole,
        ms: Date.now() - started,
      }),
    ),
    { status, headers: sent },
  );
}

/** Chunks a file is sent in, so a reader that goes away part way is seen. */
const CHUNK = 64 * 1024;

/** `bytes` as a stream that calls `ended` once: with how many went, and whether all did (false: the reader left). */
function watchedBody(
  bytes: Uint8Array,
  ended: (sent: number, whole: boolean) => void,
): ReadableStream<Uint8Array> {
  let at = 0;
  let over = false;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= bytes.byteLength) {
        controller.close();
        if (!over) {
          over = true;
          ended(at, true);
        }
        return;
      }
      const next = Math.min(at + CHUNK, bytes.byteLength);
      controller.enqueue(bytes.subarray(at, next));
      at = next;
    },
    cancel() {
      if (!over) {
        over = true;
        ended(at, false);
      }
    },
  });
}

/** Answers a request under `/app-updates/`, or undefined for any other path. */
export async function appUpdatesRoute(
  request: Request,
  url: URL,
  options: AppUpdatesOptions,
): Promise<Response | undefined> {
  if (!url.pathname.startsWith(APP_UPDATES_PREFIX)) return undefined;
  if (request.method !== "GET") return json(405, { error: "Method not allowed." });
  const key = request.headers.get(DEVICE_KEY_HEADER) ?? "";
  if (key === "" || options.deviceForKey(key) === undefined) {
    options.log?.("app-updates.refused", {
      path: url.pathname.slice(APP_UPDATES_PREFIX.length, 120),
      key: key !== "",
    });
    return json(401, { error: "Only a paired device gets the app's updates." });
  }
  if (url.pathname === MANIFEST_PATH) return manifest(request, options, key);
  if (url.pathname.startsWith(ASSETS_PREFIX)) return asset(request, url.pathname, options);
  return json(404, { error: "Not found." });
}
