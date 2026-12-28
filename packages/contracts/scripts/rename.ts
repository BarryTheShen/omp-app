/**
 * Writes what the app is called (`../src/brand.ts`) to where no TypeScript is read. After a change there:
 *   bun packages/contracts/scripts/rename.ts
 *
 * The app's name is written wherever it stands, in every file but those `isLeft` names. Its short name is the name of the
 * program behind the chats, too, so `SHORT` says where it is the app's. `written.json` keeps what the files hold, by
 * which the next run finds it, and the names the app had before: a branch from before a rename brings one back.
 */
import { readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { type Brand, brand } from "../src/brand";

export const ROOT = join(import.meta.dir, "../../..");
const WRITTEN = join(import.meta.dir, "written.json");

/** Where the short name is the app's: the words around it, `{}` in its place. */
export const SHORT: Readonly<Record<string, readonly string[]>> = {
  "apps/desktop/src-tauri/src/access.rs": ['"{} agent is controlling this computer"'],
  "apps/device/system/dev.ompapp.device.policy": [
    "Allow {} agents",
    "Extend {} agents",
    "with {} agents",
    "Set up {} agent",
    "Remove {} agent",
  ],
  "apps/native/app.json": [
    '"{} shows your photos',
    '"{} attaches the photos',
    '"{} writes what you say',
  ],
  "apps/native/glance/OmpWidget/OmpWidget.swift": ["open threads in {}."],
  "apps/native/modules/glance/ios/GlanceKit/Sources/GlanceKit/GlanceViews.swift": [
    'Text("{}")',
    '== 0 ? "{}" :',
    '"{}: nothing waits"',
    '"{}: \\(',
  ],
  "apps/native/modules/glance/ios/GlanceKit/Sources/GlanceKit/WatchViews.swift": [
    'navigationTitle("{}")',
  ],
  "apps/native/scripts/glance-targets.rb": ["CFBundleDisplayName' => '{}'"],
  "apps/qt/src/access_hub.rs": ['"{} agent is controlling this computer"'],
  "apps/qt/src/session.rs": ['"{} desktop".into()', '"{} desktop on {host}"'],
  "apps/ui/index.html": ['apple-mobile-web-app-title" content="{}"', "<title>{}</title>"],
  "apps/ui/public/manifest.webmanifest": ['"name": "{}"', '"short_name": "{}"'],
};

/** Where installed apps take their updates from, which stays what it is: GitHub forwards to a repository's new name. */
const ASKED_AT = new Set([
  "apps/desktop/src-tauri/src/update.rs",
  "apps/desktop/src-tauri/src/update_elsewhere.rs",
]);

/** Folders git ignores, by name: where the nightly update tries a tree there is no git to ask. */
const NOT_OURS = new Set([
  ...["node_modules", ".git", ".data", ".worktrees", "research", "archive", "reassessment"],
  ...["dist", "dist-chrome", "dist-test", "web-build", ".expo", ".build", ".swiftpm", ".kotlin"],
  ...["coverage", "playwright-report", "test-results", ".vscode-test"],
]);
const MADE = [
  "apps/desktop/src-tauri/target",
  "apps/desktop/src-tauri/gen",
  "apps/desktop/src-tauri/resources",
  "apps/native/android",
  "apps/native/ios",
];

/**
 * Files the name is not written to: TypeScript, which takes it from `brand`; what an update of omp or an install writes
 * (`bun.lock`, the patches, omp's own settings); the files a phone's build is known by, which nobody reads; and this
 * script's own.
 */
export function isLeft(file: string): boolean {
  return (
    /\.(tsx?|podspec)$/.test(file) ||
    file.startsWith("patches/") ||
    file.endsWith("bun.lock") ||
    file === "apps/ui/src/settings/omp-settings.json" ||
    file === "packages/contracts/scripts/written.json"
  );
}

/** Every text file of the repository, by its path from the root with `/`, and what it holds. */
export async function* texts(root = ROOT): AsyncGenerator<readonly [file: string, text: string]> {
  const folders = [root];
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      const file = relative(root, path).split(sep).join("/");
      if (entry.isDirectory() && !NOT_OURS.has(entry.name) && !MADE.includes(file))
        folders.push(path);
      if (!entry.isFile()) continue;
      const bytes = await Bun.file(path).bytes();
      // (A picture, a sound or a font has a zero byte near its start; a text has none.)
      if (!bytes.subarray(0, 8_000).includes(0)) yield [file, new TextDecoder().decode(bytes)];
    }
  }
}

const literal = (text: string): string => text.replace(/[$()*+.?[\\\]^{|}]/g, "\\$&");

/** The app's name as it may stand in a file: a line may break between its words. ("omp applies" does not have it.) */
export function nameIn(name: string): RegExp {
  const words = name.split(" ").map(literal).join("\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}-])${words}(?![\\p{L}\\p{N}-])`, "gu");
}

/** What the files hold, and what they held before that. */
export interface Written extends Brand {
  readonly before: readonly string[];
}

const GITHUB = "https://github.com/";

/**
 * Why `to` cannot be written, or null. The files take a name as it stands, in JSON, XML, a shell script and a dozen other
 * kinds, so it has nothing in it that one of them reads as its own.
 */
export function problem({ name, short, command, repository }: Brand): string | null {
  const odd = [name, short].find(
    (each) => !/^[\p{L}\p{N}](?:[\p{L}\p{N} -]*[\p{L}\p{N}])?$/u.test(each),
  );
  if (odd !== undefined) return `"${odd}" has more in it than letters, digits, spaces and hyphens`;
  if (!/^[a-z][a-z0-9-]*$/.test(command)) return `"${command}" is no name for a command`;
  return /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(repository)
    ? null
    : `"${repository}" is no repository on GitHub`;
}

/** `text` of `file`, with what `to` calls the app where `from` or a name before it stood. */
export function renamed(file: string, text: string, from: Written, to: Brand): string {
  if (isLeft(file)) return text;
  const short = (SHORT[file] ?? []).reduce(
    (now, words) =>
      now.replaceAll(words.replace("{}", from.short), () => words.replace("{}", to.short)),
    text,
  );
  // (One that is part of the new name stands in it wherever that was written already.)
  const before = from.before.filter((name) => !nameIn(name).test(to.name));
  const named = (from.name === to.name ? before : [from.name, ...before]).reduce(
    (now, name) => now.replace(nameIn(name), () => to.name),
    short,
  );
  if (ASKED_AT.has(file)) return named;
  // (`gh … --repo owner/name` has it without the address before it.)
  const [was, is] = [from, to].map(({ repository }) => repository.slice(GITHUB.length));
  return named.replace(new RegExp(`${literal(was as string)}(?![\\w-])`, "g"), () => is as string);
}

export const written = async (): Promise<Written> => Bun.file(WRITTEN).json();

if (import.meta.main) {
  const fault = problem(brand);
  if (fault !== null) throw new Error(`brand.ts: ${fault}. Nothing was written.`);
  const from = await written();
  for await (const [file, text] of texts()) {
    const now = renamed(file, text, from, brand);
    if (now === text) continue;
    await Bun.write(join(ROOT, file), now);
    console.log(file);
  }
  const before = [...new Set([...from.before, from.name])].filter((name) => name !== brand.name);
  await Bun.write(WRITTEN, `${JSON.stringify({ ...brand, before }, null, 2)}\n`);
}
