/**
 * Writes what the app is called (`../src/brand.ts`) to where no TypeScript is read. After a change there:
 *   bun packages/contracts/scripts/rename.ts
 *
 * The app's name is written wherever it stands, in every file but those `isLeft` names. Its short name is the name of the
 * program behind the chats, too, so `SHORT` says where it is the app's. `written.json` keeps what the files hold, by
 * which the next run finds it.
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
  "apps/ui/index.html": ['apple-mobile-web-app-title" content="{}"', "<title>{}</title>"],
  "apps/ui/public/manifest.webmanifest": ['"name": "{}"', '"short_name": "{}"'],
};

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
 * (`bun.lock`, the patches, omp's own settings); and the files a phone's build is known by, which nobody reads.
 */
export function isLeft(file: string): boolean {
  return (
    /\.(tsx?|podspec)$/.test(file) ||
    file.startsWith("patches/") ||
    file.endsWith("bun.lock") ||
    file === "apps/ui/src/settings/omp-settings.json"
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

/** The app's name as it may stand in a file: a line may break between its words. */
export function nameIn(name: string): RegExp {
  return new RegExp(name.split(" ").map(literal).join("\\s+"), "g");
}

/** `text` of `file`, with what `to` calls the app where `from` stood. */
export function renamed(file: string, text: string, from: Brand, to: Brand): string {
  if (isLeft(file)) return text;
  const short = (SHORT[file] ?? []).reduce(
    (now, words) =>
      now.replaceAll(words.replace("{}", from.short), () => words.replace("{}", to.short)),
    text,
  );
  return short
    .replace(nameIn(from.name), () => to.name)
    .replace(new RegExp(`${literal(from.repository)}(?![\\w-])`, "g"), () => to.repository);
}

/** What the files hold. */
export const written = async (): Promise<Brand> => Bun.file(WRITTEN).json();

if (import.meta.main) {
  const from = await written();
  for await (const [file, text] of texts()) {
    const now = renamed(file, text, from, brand);
    if (now === text) continue;
    await Bun.write(join(ROOT, file), now);
    console.log(file);
  }
  await Bun.write(WRITTEN, `${JSON.stringify(brand, null, 2)}\n`);
}
