import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { AppFailure, type ConfigChanged } from "@omp-app/contracts";
import { removeTree } from "../fs/remove-tree";
import { ConfigStoreService, createConfigStore } from "./config-store";

const temporaryDirectories: string[] = [];

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "omp-app-config-"));
  temporaryDirectories.push(directory);
  return directory;
}

async function writeText(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, "utf8");
}

async function waitForWatchers(): Promise<void> {
  // This deliberately exercises real fs.watch delivery and atomic rename debounce.
  await Bun.sleep(260);
}
/** The file was changed by hand: a busy Mac tells of that later than the usual wait (its CI, 2026-12-28). */
async function heard(changes: readonly unknown[], count: number): Promise<void> {
  const end = Date.now() + 3_000;
  while (changes.length < count && Date.now() < end) await Bun.sleep(20);
  await waitForWatchers();
}
async function appFailure(promise: Promise<unknown>): Promise<AppFailure> {
  try {
    await promise;
    throw new Error("Expected an AppFailure.");
  } catch (error) {
    expect(error).toBeInstanceOf(AppFailure);
    return error as AppFailure;
  }
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => removeTree(directory)));
});

describe("ConfigStoreService", () => {
  test("resolves global, project, and app layers with provenance and lower-layer overrides", async () => {
    const root = await temporaryDirectory();
    const project = join(root, "project");
    const agent = join(root, "agent");
    const app = join(root, "app");
    await mkdir(project, { recursive: true });
    await writeText(
      join(agent, "config.yml"),
      "compaction:\n  enabled: false\n  threshold: 80\nmodel: global-model\n",
    );
    await writeText(
      join(project, ".omp", "config.yml"),
      "compaction:\n  enabled: true\nmodel: project-model\n",
    );
    await writeText(join(app, "config.yml"), "theme: dark\n");

    const store = new ConfigStoreService({ agentDir: agent, appDataDir: app });
    const enabled = await store.read({ key: "compaction.enabled", folder: project });
    expect(enabled).toMatchObject({
      key: "compaction.enabled",
      secret: false,
      value: true,
      source: "project",
      overrides: ["global"],
    });
    expect(enabled.provenance?.origin).toBe("omp-config");
    expect(enabled.provenance?.path).toBe(join(project, ".omp", "config.yml"));

    const globalOnly = await store.read({ key: "compaction.threshold", folder: project });
    expect(globalOnly).toMatchObject({ source: "global", overrides: [] });
    const appValue = await store.read({ key: "theme", folder: null });
    expect(appValue).toMatchObject({ source: "app", overrides: [] });
    const listed = await store.list({ folder: project });
    expect(listed.entries.map((entry) => entry.key)).toContain("model");
    expect(listed.entries.map((entry) => entry.key)).toContain("theme");
    store.dispose();
  });
  test("uses the global config.yaml fallback and never creates a project .omp folder for read or watch", async () => {
    const root = await temporaryDirectory();
    const agent = join(root, "agent");
    const project = join(root, "project");
    await mkdir(project, { recursive: true });
    await writeText(join(agent, "config.yaml"), "model: fallback\n");
    const store = new ConfigStoreService({ agentDir: agent, appDataDir: join(root, "app") });
    expect(await store.read({ key: "model", folder: project })).toMatchObject({
      value: "fallback",
      source: "global",
    });
    const unsubscribe = store.subscribe(project, () => {});
    await waitForWatchers();
    expect(await Bun.file(join(project, ".omp")).exists()).toBe(false);
    unsubscribe();
    store.dispose();
  });
  test("writes the canonical config.yml while reading config.yaml as the fallback", async () => {
    const root = await temporaryDirectory();
    const agent = join(root, "agent");
    const fallbackPath = join(agent, "config.yaml");
    const canonicalPath = join(agent, "config.yml");
    await writeText(fallbackPath, "# fallback comment\nmodel: old\n");
    const store = new ConfigStoreService({ agentDir: agent, appDataDir: join(root, "app") });
    const revision = (await store.list({ folder: null })).revision;
    await store.write({
      key: "model",
      layer: "global",
      folder: null,
      expectedRevision: revision,
      value: { secret: false, value: "new" },
    });
    expect(await Bun.file(canonicalPath).exists()).toBe(true);
    expect(await readFile(canonicalPath, "utf8")).toContain("# fallback comment");
    const read = await store.read({ key: "model", folder: null });
    expect(read).toMatchObject({ secret: false, value: "new" });
    store.dispose();
  });
  test("resolves the injected omp profile and app-data environment paths", () => {
    // A full path where the tests run (`D:\config-store-home` on Windows), as the store resolves it.
    const root = resolve("/config-store-home");
    const store = new ConfigStoreService({
      homeDir: root,
      env: { OMP_PROFILE: "work", OMP_APP_DATA_DIR: "~/app-data" },
    });
    expect(store.agentDir).toBe(join(root, ".omp", "profiles", "work", "agent"));
    expect(store.appDataDir).toBe(join(root, "app-data"));
    store.dispose();
  });

  test("reports runtime and environment precedence while retaining lower configured layers", async () => {
    const root = await temporaryDirectory();
    const agent = join(root, "agent");
    await writeText(join(agent, "config.yml"), "model: global\n");
    const store = new ConfigStoreService({
      agentDir: agent,
      environmentValues: async () => ({ model: "environment" }),
      runtimeValues: { thinking: "runtime" },
    });
    expect(await store.read({ key: "model", folder: null })).toMatchObject({
      source: "env",
      overrides: ["global"],
    });
    expect(await store.read({ key: "thinking", folder: null })).toMatchObject({
      source: "runtime",
    });
    store.dispose();
  });

  test("a change is told by the setting's own name, each one of a hand edit, a whole section as itself", async () => {
    const root = await temporaryDirectory();
    const agent = join(root, "agent");
    await writeText(join(agent, "config.yml"), "goal:\n  enabled: true\ntheme: dark\n");
    const store = new ConfigStoreService({
      agentDir: agent,
      appDataDir: join(root, "app"),
      defaultValues: { "goal.enabled": true, theme: "dark", modelRoles: {} },
      registryKeys: ["goal.enabled", "theme", "modelRoles"],
    });
    const changes: ConfigChanged[] = [];
    const unsubscribe = store.subscribe(null, (change) => {
      changes.push(change);
    });
    try {
      await waitForWatchers();
      const revision = (await store.list({ folder: null })).revision;
      await store.write({
        key: "goal.enabled",
        layer: "global",
        folder: null,
        expectedRevision: revision,
        value: { secret: false, value: false },
      });
      await waitForWatchers();
      expect(
        changes.map(({ key, entry }) => ({ key, value: (entry as { value?: unknown }).value })),
      ).toEqual([{ key: "goal.enabled", value: false }]);

      changes.length = 0;
      await writeText(
        join(agent, "config.yml"),
        "goal:\n  enabled: true\ntheme: light\nmodelRoles:\n  default: fake/model\nmine:\n  own: 1\n",
      );
      await heard(changes, 4);
      expect(changes.map(({ key }) => key).sort()).toEqual([
        "goal.enabled",
        "mine.own",
        "modelRoles",
        "theme",
      ]);
    } finally {
      unsubscribe();
      store.dispose();
    }
  });

  test("redacts credential-like values in reads, lists, writes, and events", async () => {
    const root = await temporaryDirectory();
    const agent = join(root, "agent");
    const app = join(root, "app");
    await writeText(join(agent, "config.yml"), "provider:\n  apiKey: first-secret\n  name: demo\n");
    const changes: unknown[] = [];
    const store = new ConfigStoreService({ agentDir: agent, appDataDir: app });
    const unsubscribe = store.subscribe(null, (change) => {
      changes.push(change);
    });
    await waitForWatchers();

    const read = await store.read({ key: "provider.apiKey", folder: null });
    expect(read).toMatchObject({ secret: true, isSet: true, source: "global" });
    expect(JSON.stringify(read)).not.toContain("first-secret");
    const parent = await store.read({ key: "provider", folder: null });
    expect(JSON.stringify(parent)).not.toContain("first-secret");

    const revision = (await store.list({ folder: null })).revision;
    const writeResult = await store.write({
      key: "provider.apiKey",
      layer: "global",
      folder: null,
      expectedRevision: revision,
      value: { secret: true, action: "set", value: "second-secret" },
    });
    expect(JSON.stringify(writeResult)).not.toContain("second-secret");
    await waitForWatchers();
    expect(changes).toHaveLength(1);
    expect(JSON.stringify(changes[0])).not.toContain("second-secret");

    await writeText(
      join(agent, "config.yml"),
      "provider:\n  apiKey: external-secret\n  name: demo\n",
    );
    await heard(changes, 2);
    expect(changes).toHaveLength(2);
    expect(JSON.stringify(changes[1])).not.toContain("external-secret");
    unsubscribe();
    store.dispose();
  });

  test("treats credential-shaped values and header maps as secrets whatever the key", async () => {
    const root = await temporaryDirectory();
    const agent = join(root, "agent");
    // Fake credentials are assembled at runtime so no source line looks like a real secret (the PR
    // gate rejects those); the store must still recognise the assembled values.
    const bearer = ["Bearer", "t".repeat(32)].join(" ");
    const apiKey = ["sk", "ant", "k".repeat(30)].join("-");
    const password = "p".repeat(14);
    await writeText(
      join(agent, "config.yml"),
      [
        "providers:",
        "  custom:",
        "    baseUrl: https://example.test/v1",
        "    headers:",
        `      Authorization: ${bearer}`,
        `    extra: ${apiKey}`,
        `    mirror: https://user:${password}@mirror.example.test/v1`,
        "",
      ].join("\n"),
    );
    const store = new ConfigStoreService({ agentDir: agent, appDataDir: join(root, "app") });
    const listed = JSON.stringify(await store.list({ folder: null }));
    for (const leaked of ["t".repeat(32), apiKey, password]) {
      expect(listed).not.toContain(leaked);
    }
    for (const key of [
      "providers.custom.headers.Authorization",
      "providers.custom.extra",
      "providers.custom.mirror",
    ]) {
      expect(await store.read({ key, folder: null })).toMatchObject({ secret: true, isSet: true });
    }
    expect(await store.read({ key: "providers.custom.baseUrl", folder: null })).toMatchObject({
      secret: false,
      value: "https://example.test/v1",
    });

    // A value shown as secret can only be set or unset, so the UI can never write a placeholder back.
    const revision = (await store.list({ folder: null })).revision;
    const plainWrite = await appFailure(
      store.write({
        key: "providers.custom.extra",
        layer: "global",
        folder: null,
        expectedRevision: revision,
        value: { secret: false, value: "replaced" },
      }),
    );
    expect(plainWrite.appError.code).toBe("invalid_args");
    await store.write({
      key: "providers.custom.extra",
      layer: "global",
      folder: null,
      expectedRevision: revision,
      value: { secret: true, action: "unset" },
    });
    store.dispose();
  });

  test("patches one YAML key atomically while keeping comments and unrelated keys", async () => {
    const root = await temporaryDirectory();
    const agent = join(root, "agent");
    const configPath = join(agent, "config.yml");
    await writeText(configPath, "# keep this comment\nfirst: one\nsecond: two\n");
    const store = new ConfigStoreService({ agentDir: agent, appDataDir: join(root, "app") });
    const revision = (await store.list({ folder: null })).revision;
    await store.write({
      key: "first",
      layer: "global",
      folder: null,
      expectedRevision: revision,
      value: { secret: false, value: "changed" },
    });
    const content = await readFile(configPath, "utf8");
    expect(content).toContain("# keep this comment");
    expect(content).toContain("first: changed");
    expect(content).toContain("second: two");
    expect(content.indexOf("first:")).toBeLessThan(content.indexOf("second:"));
    store.dispose();
  });

  test("a plain unset removes only the key, so omp's default applies again and the file's comments stay", async () => {
    const root = await temporaryDirectory();
    const agent = join(root, "agent");
    const configPath = join(agent, "config.yml");
    await writeText(
      configPath,
      "# keep this comment\ngoal:\n  enabled: false\ntheme:\n  dark: titanium\n  light: paper\n",
    );
    const store = new ConfigStoreService({
      agentDir: agent,
      appDataDir: join(root, "app"),
      defaultValues: { "goal.enabled": true },
    });
    const unset = async (key: string) =>
      store.unset({
        key,
        layer: "global",
        folder: null,
        expectedRevision: (await store.list({ folder: null })).revision,
      });
    const result = await unset("goal.enabled");
    expect(result.entry).toMatchObject({ key: "goal.enabled", secret: false, value: true });
    expect(result.entry.source).not.toBe("global");
    // Nothing sets it afterwards (no default either): no value.
    expect((await unset("theme.dark")).entry).toMatchObject({ key: "theme.dark", value: null });
    const content = await readFile(configPath, "utf8");
    expect(content).toContain("# keep this comment\ngoal: {}");
    expect(content).not.toContain("enabled");
    expect(content).not.toContain("dark");
    expect(content).toContain("theme:\n  light: paper");
    // Unsetting what is not there changes nothing.
    await unset("goal.enabled");
    expect(await readFile(configPath, "utf8")).toBe(content);
    store.dispose();
  });

  test("rejects a compare-and-swap write after an external edit", async () => {
    const root = await temporaryDirectory();
    const agent = join(root, "agent");
    const configPath = join(agent, "config.yml");
    await writeText(configPath, "model: old\n");
    const store = new ConfigStoreService({ agentDir: agent, appDataDir: join(root, "app") });
    const revision = (await store.list({ folder: null })).revision;
    await writeFile(configPath, "model: external\n", "utf8");
    const error = await appFailure(
      store.write({
        key: "model",
        layer: "global",
        folder: null,
        expectedRevision: revision,
        value: { secret: false, value: "new" },
      }),
    );
    expect(error.appError.code).toBe("conflict");
    store.dispose();
  });

  test("requires an existing project folder for project writes and reports malformed YAML as AppFailure", async () => {
    const root = await temporaryDirectory();
    const agent = join(root, "agent");
    const store = new ConfigStoreService({ agentDir: agent, appDataDir: join(root, "app") });
    const missingFolder = join(root, "missing");
    const missingFolderError = await appFailure(
      store.write({
        key: "model",
        layer: "project",
        folder: missingFolder,
        expectedRevision: null,
        value: { secret: false, value: "x" },
      }),
    );
    expect(missingFolderError.appError.code).toBe("not_found");

    await mkdir(join(root, "project"), { recursive: true });
    await writeText(join(agent, "config.yml"), "model: [unterminated\n");
    const malformed = await appFailure(store.list({ folder: null }));
    expect(malformed.appError.code).toBe("invalid_args");
    store.dispose();
  });

  test("publishes an in-app write once, and a later external edit once more", async () => {
    const root = await temporaryDirectory();
    const agent = join(root, "agent");
    const configPath = join(agent, "config.yml");
    await writeText(configPath, "model: old\n");
    const events: ConfigChangedLike[] = [];
    const store = new ConfigStoreService({ agentDir: agent, appDataDir: join(root, "app") });
    const unsubscribe = store.subscribe(null, (change) => {
      events.push(change);
    });
    await waitForWatchers();
    const revision = (await store.list({ folder: null })).revision;
    await store.write({
      key: "model",
      layer: "global",
      folder: null,
      expectedRevision: revision,
      value: { secret: false, value: "own" },
    });
    await waitForWatchers();
    expect(events).toHaveLength(1);
    expect(events[0]?.key).toBe("model");
    await writeFile(configPath, "model: external\n", "utf8");
    await heard(events, 2);
    expect(events).toHaveLength(2);
    expect(events[1]?.key).toBe("model");
    unsubscribe();
    store.dispose();
  });

  test("an in-app write reaches a folder subscriber with the new value and revision, and a write that changes nothing reaches nobody", async () => {
    const root = await temporaryDirectory();
    const agent = join(root, "agent");
    const project = join(root, "project");
    await writeText(join(agent, "config.yml"), "model: old\n");
    await mkdir(project, { recursive: true });
    const store = new ConfigStoreService({ agentDir: agent, appDataDir: join(root, "app") });
    const changes: ConfigChanged[] = [];
    const unsubscribe = store.subscribe(project, (change) => {
      changes.push(change);
    });
    try {
      await waitForWatchers();
      const revision = (await store.list({ folder: null })).revision;
      await store.write({
        key: "model",
        layer: "global",
        folder: null,
        expectedRevision: revision,
        value: { secret: false, value: "new" },
      });
      await waitForWatchers();
      // The folder subscriber hears the change with its own scope's revision, which the global write moved too.
      const projectRevision = (await store.list({ folder: project })).revision;
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({
        key: "model",
        layer: "global",
        folder: null,
        revision: projectRevision,
      });
      expect(changes[0]?.entry).toMatchObject({ key: "model", value: "new" });
      const globalRevision = (await store.list({ folder: null })).revision;
      await store.write({
        key: "model",
        layer: "global",
        folder: null,
        expectedRevision: globalRevision,
        value: { secret: false, value: "new" },
      });
      await waitForWatchers();
      expect(changes).toHaveLength(1);
    } finally {
      unsubscribe();
      store.dispose();
    }
  });
});

type ConfigChangedLike = { readonly key: string };

describe("credential names and value types", () => {
  test("a boolean under a credential-looking parent is a plain setting, and a string under it stays secret", async () => {
    const root = await temporaryDirectory();
    const store = createConfigStore({
      agentDir: join(root, "agent"),
      appDataDir: join(root, "app"),
      defaultValues: { "secrets.enabled": false, "secrets.sharedValue": "plain-text" },
    });
    expect(await store.read({ key: "secrets.enabled", folder: null })).toMatchObject({
      secret: false,
      value: false,
    });
    expect(await store.read({ key: "secrets.sharedValue", folder: null })).toMatchObject({
      secret: true,
      isSet: true,
    });
  });
  test("a boolean is written as a plain setting under a credential-looking name that has no value yet; a string is not", async () => {
    const root = await temporaryDirectory();
    // No defaults known, as for `omp-app secret`, which turns Hide Secrets on without the app running.
    const store = createConfigStore({
      agentDir: join(root, "agent"),
      appDataDir: join(root, "app"),
    });
    try {
      const { revision } = await store.list({ folder: null });
      await store.write({
        key: "secrets.enabled",
        layer: "global",
        value: { secret: false, value: true },
        folder: null,
        expectedRevision: revision,
      });
      expect(await store.read({ key: "secrets.enabled", folder: null })).toMatchObject({
        secret: false,
        value: true,
      });
      const after = await store.list({ folder: null });
      await expect(
        store.write({
          key: "secrets.apiToken",
          layer: "global",
          value: { secret: false, value: "plain-text-token" },
          folder: null,
          expectedRevision: after.revision,
        }),
      ).rejects.toThrow("Credential settings require a secret write.");
    } finally {
      store.dispose();
    }
  });
  test("Hide Secrets' word values (omp 19.4.2: auto, on, off) are plain, written and read as they are", async () => {
    const root = await temporaryDirectory();
    const store = createConfigStore({
      agentDir: join(root, "agent"),
      appDataDir: join(root, "app"),
      defaultValues: { "secrets.enabled": "auto" },
    });
    try {
      expect(await store.read({ key: "secrets.enabled", folder: null })).toMatchObject({
        secret: false,
        value: "auto",
      });
      const { revision } = await store.list({ folder: null });
      await store.write({
        key: "secrets.enabled",
        layer: "global",
        value: { secret: false, value: "on" },
        folder: null,
        expectedRevision: revision,
      });
      expect(await store.read({ key: "secrets.enabled", folder: null })).toMatchObject({
        secret: false,
        value: "on",
      });
    } finally {
      store.dispose();
    }
  });
});

describe("a list of only what differs from omp's defaults", () => {
  test("has what a file, a variable or a lower layer gives, and nothing that is as omp has it", async () => {
    const root = await temporaryDirectory();
    const agent = join(root, "agent");
    await writeText(join(agent, "config.yml"), "model: mine\napiKey: a-secret\n");
    const store = createConfigStore({
      agentDir: agent,
      appDataDir: join(root, "app"),
      defaultValues: { model: "omp-default", steps: 3, apiKey: null },
    });
    try {
      const all = await store.list({ folder: null });
      expect(all.entries.map((entry) => entry.key).sort()).toEqual(["apiKey", "model", "steps"]);
      const changed = await store.list({ folder: null, changedOnly: true });
      expect(changed.entries).toEqual(all.entries.filter((entry) => entry.key !== "steps"));
      // A write is compared against the same revision, and the names of all settings stay out.
      expect(changed.revision).toBe(all.revision);
      expect(changed.availableKeys).toBeUndefined();
    } finally {
      store.dispose();
    }
  });
});

describe("ConfigStoreService defaults handed over after creation", () => {
  test("omits registry keys until defaults load, including an empty loaded registry", async () => {
    const root = await temporaryDirectory();
    const store = new ConfigStoreService({
      agentDir: join(root, "agent"),
      appDataDir: join(root, "app"),
    });
    try {
      expect((await store.list({ folder: null })).availableKeys).toBeUndefined();
      await store.setDefaults({});
      expect((await store.list({ folder: null })).availableKeys).toEqual([]);
      await store.setDefaults({ model: "omp-default" });
      expect((await store.list({ folder: null })).availableKeys).toEqual(["model"]);
    } finally {
      store.dispose();
    }
  });
  test("setDefaults publishes each setting whose entry changed; a user value still wins", async () => {
    const root = await temporaryDirectory();
    const agent = join(root, "agent");
    await writeText(join(agent, "config.yml"), "model: user-value\n");
    const store = new ConfigStoreService({ agentDir: agent, appDataDir: join(root, "app") });
    const changes: ConfigChanged[] = [];
    const unsubscribe = store.subscribe(null, (change) => {
      changes.push(change);
    });
    try {
      await store.setDefaults({ model: "omp-default", "compaction.enabled": false });
      expect(changes.map((change) => change.key).sort()).toEqual(["compaction.enabled", "model"]);
      expect(changes.find((change) => change.key === "compaction.enabled")).toMatchObject({
        layer: "default",
        folder: null,
        entry: { key: "compaction.enabled", value: false, source: "default" },
      });
      // The user's value still wins; its entry now lists the omp default it overrides.
      expect(await store.read({ key: "model", folder: null })).toMatchObject({
        value: "user-value",
        source: "global",
        overrides: ["default"],
      });
      expect(changes.find((change) => change.key === "model")).toMatchObject({
        entry: { value: "user-value", source: "global", overrides: ["default"] },
      });

      const afterFirst = changes.length;
      await store.setDefaults({ model: "omp-default", "compaction.enabled": true });
      expect(changes.slice(afterFirst)).toEqual([
        expect.objectContaining({
          key: "compaction.enabled",
          entry: expect.objectContaining({ value: true, source: "default" }),
        }),
      ]);

      const afterSecond = changes.length;
      await store.setDefaults({ model: "omp-default", "compaction.enabled": true });
      expect(changes).toHaveLength(afterSecond);
    } finally {
      unsubscribe();
      store.dispose();
    }
  });
});
