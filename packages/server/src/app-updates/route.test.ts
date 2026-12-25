import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { appUpdatesRoute, DEVICE_KEY_HEADER } from "./route";

const WORKTREE_DATA = path.resolve(import.meta.dir, "../../../../.data");
const RUNTIME = "f1ngerprint0";
const PUBLISHED = "1796284800000";
const BUNDLE = "_expo/static/js/ios/index-abc.hbc";
const ICON = "assets/0f1e2d";
const KEY = "paired-device-key";

let dir = "";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

beforeAll(async () => {
  await mkdir(WORKTREE_DATA, { recursive: true });
  dir = await mkdtemp(path.join(WORKTREE_DATA, "app-updates-"));
  const folder = path.join(dir, RUNTIME, PUBLISHED);
  await mkdir(path.join(folder, path.dirname(BUNDLE)), { recursive: true });
  await mkdir(path.join(folder, "assets"), { recursive: true });
  await writeFile(path.join(folder, BUNDLE), "console.log('new bundle');");
  await writeFile(path.join(folder, ICON), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  await writeFile(path.join(folder, "secret.txt"), "not part of the update");
  await writeFile(
    path.join(folder, "metadata.json"),
    JSON.stringify({
      version: 0,
      bundler: "metro",
      fileMetadata: { ios: { bundle: BUNDLE, assets: [{ path: ICON, ext: "png" }] } },
    }),
  );
  await writeFile(path.join(folder, "expoConfig.json"), JSON.stringify({ name: "omp app" }));
  await mkdir(path.join(dir, "signing"), { recursive: true });
  await writeFile(
    path.join(dir, "signing", "private-key.pem"),
    privateKey.export({ type: "pkcs8", format: "pem" }) as string,
  );
});

afterAll(async () => {
  await removeTree(dir);
});

const options = () => ({
  dir,
  deviceForKey: (key: string) => (key === KEY ? "device-1" : undefined),
  origin: () => "https://server.example",
});

const ask = (pathname: string, headers: Record<string, string> = {}) => {
  const url = new URL(`https://server.example${pathname}`);
  return appUpdatesRoute(new Request(url.href, { headers }), url, options());
};

const manifestHeaders = (extra: Record<string, string> = {}) => ({
  [DEVICE_KEY_HEADER]: KEY,
  "expo-protocol-version": "1",
  "expo-platform": "ios",
  "expo-runtime-version": RUNTIME,
  ...extra,
});

/** The parts of a `multipart/mixed` answer: each part's name, headers and body. */
async function partsOf(response: Response) {
  const boundary = /boundary=(.+)$/.exec(response.headers.get("content-type") ?? "")?.[1] ?? "";
  const text = await response.text();
  return text
    .split(`--${boundary}`)
    .slice(1, -1)
    .map((chunk) => {
      const [head = "", ...rest] = chunk.replace(/^\r\n/, "").split("\r\n\r\n");
      const headers = new Map(
        head.split("\r\n").map((line) => {
          const at = line.indexOf(":");
          return [line.slice(0, at).toLowerCase(), line.slice(at + 1).trim()] as const;
        }),
      );
      const name = /name="([^"]+)"/.exec(headers.get("content-disposition") ?? "")?.[1];
      return { name, headers, body: rest.join("\r\n\r\n").replace(/\r\n$/, "") };
    });
}

describe("app updates", () => {
  test("only a paired device gets anything, manifest or file", async () => {
    const manifest = await ask(
      "/app-updates/manifest",
      manifestHeaders({ [DEVICE_KEY_HEADER]: "stranger" }),
    );
    expect(manifest?.status).toBe(401);
    const file = await ask(`/app-updates/assets/${RUNTIME}/${PUBLISHED}/${BUNDLE}`);
    expect(file?.status).toBe(401);
    expect(await ask("/elsewhere", manifestHeaders())).toBeUndefined();
  });

  test("a paired device gets the newest update for its runtime, signed by the server's key", async () => {
    const response = await ask(
      "/app-updates/manifest",
      manifestHeaders({ "expo-expect-signature": "sig, keyid" }),
    );
    expect(response?.status).toBe(200);
    expect(response?.headers.get("expo-protocol-version")).toBe("1");
    const parts = await partsOf(response as Response);
    const manifestPart = parts.find((part) => part.name === "manifest");
    const manifest = JSON.parse(manifestPart?.body ?? "{}");
    expect(manifest.runtimeVersion).toBe(RUNTIME);
    expect(manifest.createdAt).toBe(new Date(Number(PUBLISHED)).toISOString());
    expect(manifest.launchAsset.url).toBe(
      `https://server.example/app-updates/assets/${RUNTIME}/${PUBLISHED}/${BUNDLE}`,
    );
    expect(manifest.launchAsset.contentType).toBe("application/javascript");
    expect(manifest.assets.map((asset: { url: string }) => asset.url)).toEqual([
      `https://server.example/app-updates/assets/${RUNTIME}/${PUBLISHED}/${ICON}`,
    ]);

    const signature = manifestPart?.headers.get("expo-signature") ?? "";
    expect(signature).toContain('keyid="main"');
    const sig = /sig="([^"]+)"/.exec(signature)?.[1] ?? "";
    const verified = createVerify("RSA-SHA256")
      .update(manifestPart?.body ?? "", "utf8")
      .verify(publicKey, sig, "base64");
    expect(verified).toBe(true);

    const extensions = JSON.parse(parts.find((part) => part.name === "extensions")?.body ?? "{}");
    expect(Object.values(extensions.assetRequestHeaders)).toEqual([
      { [DEVICE_KEY_HEADER]: KEY },
      { [DEVICE_KEY_HEADER]: KEY },
    ]);
  });

  test("an app already on the newest update, or on a runtime with none, is told there is no update", async () => {
    const first = await partsOf(
      (await ask("/app-updates/manifest", manifestHeaders())) as Response,
    );
    const id: string = JSON.parse(first.find((part) => part.name === "manifest")?.body ?? "{}").id;
    const asks: Record<string, string>[] = [
      { "expo-current-update-id": id },
      { "expo-runtime-version": "other-runtime" },
    ];
    for (const extra of asks) {
      const parts = await partsOf(
        (await ask("/app-updates/manifest", manifestHeaders(extra))) as Response,
      );
      expect(parts.map((part) => part.name)).toEqual(["directive"]);
      expect(JSON.parse(parts[0]?.body ?? "{}")).toEqual({ type: "noUpdateAvailable" });
    }
  });

  test("serves only the files the update names, never a path out of it", async () => {
    const paired = { [DEVICE_KEY_HEADER]: KEY };
    const bundle = await ask(`/app-updates/assets/${RUNTIME}/${PUBLISHED}/${BUNDLE}`, paired);
    expect(bundle?.status).toBe(200);
    expect(bundle?.headers.get("content-type")).toBe("application/javascript");
    expect(await bundle?.text()).toBe("console.log('new bundle');");
    expect(
      (await ask(`/app-updates/assets/${RUNTIME}/${PUBLISHED}/secret.txt`, paired))?.status,
    ).toBe(404);
    // The URL parser itself resolves a `%2E%2E` segment; an encoded slash reaches the route as `assets/../secret.txt`.
    expect(
      (await ask(`/app-updates/assets/${RUNTIME}/${PUBLISHED}/assets%2F..%2Fsecret.txt`, paired))
        ?.status,
    ).toBe(400);
    expect(
      (await ask(`/app-updates/assets/..%2F..%2Fetc/${PUBLISHED}/passwd`, paired))?.status,
    ).toBe(404);
  });

  test("an app that accepts gzip gets the bundle gzipped and the image as it is", async () => {
    const accepting = { [DEVICE_KEY_HEADER]: KEY, "accept-encoding": "br, gzip" };
    const bundle = await ask(`/app-updates/assets/${RUNTIME}/${PUBLISHED}/${BUNDLE}`, accepting);
    expect(bundle?.headers.get("content-encoding")).toBe("gzip");
    expect(bundle?.headers.get("content-type")).toBe("application/javascript");
    const body = new Uint8Array((await bundle?.arrayBuffer()) ?? new ArrayBuffer(0));
    expect(new TextDecoder().decode(Bun.gunzipSync(body))).toBe("console.log('new bundle');");
    const icon = await ask(`/app-updates/assets/${RUNTIME}/${PUBLISHED}/${ICON}`, accepting);
    expect(icon?.headers.get("content-encoding")).toBeNull();
    expect([...new Uint8Array((await icon?.arrayBuffer()) ?? new ArrayBuffer(0))]).toEqual([
      0x89, 0x50, 0x4e, 0x47,
    ]);
    const plain = await ask(`/app-updates/assets/${RUNTIME}/${PUBLISHED}/${BUNDLE}`, {
      [DEVICE_KEY_HEADER]: KEY,
    });
    expect(plain?.headers.get("content-encoding")).toBeNull();
  });

  test("an app that accepts Brotli gets the copy the publish made beside the file; one that accepts only gzip, gzip", async () => {
    const { brotliCompressSync, brotliDecompressSync } = await import("node:zlib");
    const copy = path.join(dir, RUNTIME, PUBLISHED, `${BUNDLE}.br`);
    await writeFile(copy, brotliCompressSync(Buffer.from("console.log('new bundle');")));
    try {
      const url = `/app-updates/assets/${RUNTIME}/${PUBLISHED}/${BUNDLE}`;
      const brotli = await ask(url, { [DEVICE_KEY_HEADER]: KEY, "accept-encoding": "br, gzip" });
      expect(brotli?.headers.get("content-encoding")).toBe("br");
      const body = Buffer.from((await brotli?.arrayBuffer()) ?? new ArrayBuffer(0));
      expect(brotliDecompressSync(body).toString()).toBe("console.log('new bundle');");
      const gzip = await ask(url, { [DEVICE_KEY_HEADER]: KEY, "accept-encoding": "gzip" });
      expect(gzip?.headers.get("content-encoding")).toBe("gzip");
      // The copy itself is not a file of the update.
      expect((await ask(`${url}.br`, { [DEVICE_KEY_HEADER]: KEY }))?.status).toBe(404);
    } finally {
      await rm(copy);
    }
  });

  test("an app running an update the publish made a patch from gets the bundle as that patch; any other app, the whole bundle", async () => {
    const base = "993afb2a-6358-40e2-8fbd-e4ab7bbea45e";
    const patches = path.join(dir, RUNTIME, PUBLISHED, "patches");
    await mkdir(patches, { recursive: true });
    await writeFile(path.join(patches, `${base}.bsdiff`), "BSDIFF40-patch-bytes");
    // Where a running-update id of `../outside` would lead, if it were joined to the path unchecked.
    const outside = path.join(dir, RUNTIME, PUBLISHED, "outside.bsdiff");
    await writeFile(outside, "not a patch");
    try {
      const url = `/app-updates/assets/${RUNTIME}/${PUBLISHED}/${BUNDLE}`;
      const asking = { [DEVICE_KEY_HEADER]: KEY, "accept-encoding": "br, gzip", "a-im": "bsdiff" };
      const patched = await ask(url, { ...asking, "expo-current-update-id": base.toUpperCase() });
      expect(patched?.status).toBe(226);
      expect(patched?.headers.get("im")).toBe("bsdiff");
      expect(patched?.headers.get("expo-base-update-id")).toBe(base);
      expect(patched?.headers.get("content-encoding")).toBeNull();
      expect(patched?.headers.get("cache-control")).toContain("no-store");
      expect(await patched?.text()).toBe("BSDIFF40-patch-bytes");
      // Another running update, or no patch asked for: the whole bundle, as before.
      for (const headers of [
        { ...asking, "expo-current-update-id": "00000000-0000-0000-0000-000000000000" },
        { [DEVICE_KEY_HEADER]: KEY, "expo-current-update-id": base },
        { ...asking, "expo-current-update-id": "../outside" },
      ]) {
        const whole = await ask(url, headers);
        expect(whole?.status).toBe(200);
        expect(whole?.headers.get("im")).toBeNull();
        expect(whole?.headers.get("vary")).toContain("Expo-Current-Update-ID");
      }
      // Patches are not files of the update, and only the bundle is ever patched.
      expect(
        (await ask(`/app-updates/assets/${RUNTIME}/${PUBLISHED}/patches/${base}.bsdiff`, asking))
          ?.status,
      ).toBe(404);
      const icon = await ask(`/app-updates/assets/${RUNTIME}/${PUBLISHED}/${ICON}`, {
        ...asking,
        "expo-current-update-id": base,
      });
      expect(icon?.status).toBe(200);
    } finally {
      await rm(patches, { recursive: true });
      await rm(outside);
    }
  });

  test("each file's sending is logged when it ends: all of it, or how much went before the app went away", async () => {
    const lines: Record<string, string | number | boolean>[] = [];
    const url = new URL(
      `https://server.example/app-updates/assets/${RUNTIME}/${PUBLISHED}/${BUNDLE}`,
    );
    const headers = { [DEVICE_KEY_HEADER]: KEY };
    const log = (event: string, fields: Readonly<Record<string, string | number | boolean>>) => {
      if (event === "app-updates.asset") lines.push({ ...fields });
    };
    const whole = await appUpdatesRoute(new Request(url.href, { headers }), url, {
      ...options(),
      log,
    });
    const body = await whole?.text();
    expect(body).toBe("console.log('new bundle');");
    expect(whole?.headers.get("content-length")).toBe(String(body?.length));
    expect(lines).toEqual([
      expect.objectContaining({
        whole: true,
        sent: body?.length,
        total: body?.length,
        encoding: "none",
      }),
    ]);
    const left = await appUpdatesRoute(new Request(url.href, { headers }), url, {
      ...options(),
      log,
    });
    await left?.body?.cancel();
    expect(lines[1]).toEqual(expect.objectContaining({ whole: false }));
  });

  test("an update the app reports as failed to launch is never offered again; the one before it is", async () => {
    const newer = String(Number(PUBLISHED) + 60_000);
    const folder = path.join(dir, RUNTIME, newer);
    await mkdir(path.join(folder, path.dirname(BUNDLE)), { recursive: true });
    await writeFile(path.join(folder, BUNDLE), "throw new Error('crashes at start');");
    await writeFile(
      path.join(folder, "metadata.json"),
      JSON.stringify({ version: 0, fileMetadata: { ios: { bundle: BUNDLE, assets: [] } } }),
    );
    await writeFile(path.join(folder, "expoConfig.json"), JSON.stringify({ name: "omp app" }));
    const offered = async (extra: Record<string, string>) => {
      const parts = await partsOf(
        (await ask("/app-updates/manifest", manifestHeaders(extra))) as Response,
      );
      return JSON.parse(parts[0]?.body ?? "{}") as {
        id?: string;
        createdAt?: string;
        type?: string;
      };
    };
    try {
      const newest = await offered({});
      expect(newest.createdAt).toBe(new Date(Number(newer)).toISOString());
      const older = await offered({
        "expo-recent-failed-update-ids": `"${newest.id?.toUpperCase()}", "00000000-0000-0000-0000-000000000000"`,
      });
      expect(older.createdAt).toBe(new Date(Number(PUBLISHED)).toISOString());
      // On the one before already: nothing to offer, rather than the update that crashed it.
      expect(
        await offered({
          "expo-recent-failed-update-ids": `"${newest.id}"`,
          "expo-current-update-id": older.id ?? "",
        }),
      ).toEqual({ type: "noUpdateAvailable" });
      expect(
        await offered({ "expo-recent-failed-update-ids": `"${newest.id}", "${older.id}"` }),
      ).toEqual({ type: "noUpdateAvailable" });
    } finally {
      await removeTree(folder);
    }
  });
});
