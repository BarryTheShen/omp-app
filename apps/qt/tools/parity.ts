// What each of the app's three clients asks the server for, read from the code each is built from: every port's methods,
// what a chat asks omp, and the server's capabilities a client uses. `parity.test.ts` holds the three together.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { CHAT_HOST_METHOD_NAMES } from "../../../packages/contracts/src/chat-host/method-names";
import * as contracts from "../../../packages/contracts/src/index";
import { CALLS_BY_TRIES } from "../../../packages/contracts/src/ports/again";

export type App = "web" | "phone" | "desktop";
export const APPS: readonly App[] = ["web", "phone", "desktop"];
const repository = resolve(import.meta.dir, "../../..");

/** Every port's methods, as `<port>.<method>`: the contracts' two lists hold each of them (`again.test.ts` there). */
const CALLS: readonly string[] = [
  ...CALLS_BY_TRIES.again,
  ...CALLS_BY_TRIES.once.flatMap((each) => each.calls),
].sort();

/** A port's name in the clients' code, by its id. */
const constantOf = new Map<string, string>();
for (const [name, value] of Object.entries(contracts))
  if (typeof value === "object" && value !== null && "methods" in value && "name" in value)
    constantOf.set(String(value.name), name);

const PACKAGES: Readonly<Record<string, string>> = {
  "@omp-app/client": "packages/client/src/index.ts",
  "@omp-app/visuals": "packages/visuals/src/index.ts",
};

/** The files an entry's imports reach, with their text. */
function reached(entry: string, endings: readonly string[]): Map<string, string> {
  const files = new Map<string, string>();
  const next = [join(repository, entry)];
  for (let file = next.pop(); file !== undefined; file = next.pop()) {
    if (files.has(file)) continue;
    const text = readFileSync(file, "utf8");
    files.set(file, text);
    for (const [, name = ""] of text.matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)) {
      const own = PACKAGES[name];
      if (!name.startsWith(".") && own === undefined) continue;
      const base = own === undefined ? resolve(dirname(file), name) : join(repository, own);
      const found = ["", ...endings]
        .map((ending) => base + ending)
        .find((at) => /\.(tsx?|mjs)$/.test(at) && existsSync(at) && statSync(at).isFile());
      if (found !== undefined) next.push(found);
    }
  }
  return files;
}

function filesUnder(folder: string, ending: RegExp): [string, string][] {
  return readdirSync(join(repository, folder), { withFileTypes: true }).flatMap((entry) => {
    const at = `${folder}/${entry.name}`;
    if (entry.isDirectory()) return filesUnder(at, ending);
    return ending.test(entry.name) ? [[at, readFileSync(join(repository, at), "utf8")]] : [];
  });
}

const PAGES = [".ts", ".tsx", "/index.ts", "/index.tsx"];
/** Lists of the server's calls, which use none of them. */
const LISTS = /\/(again|answers|probe)\.rs$/;
export const files: Readonly<Record<App, ReadonlyMap<string, string>>> = {
  web: reached("apps/ui/src/main.tsx", PAGES),
  phone: reached("apps/native/index.ts", [
    ".ios.ts",
    ".ios.tsx",
    ".native.ts",
    ".native.tsx",
    ...PAGES,
  ]),
  desktop: new Map(
    [
      ...filesUnder("apps/qt/qml", /\.(qml|mjs)$/),
      ...filesUnder("apps/qt/src", /\.rs$/),
      ...filesUnder("apps/qt/core/src", /\.rs$/),
    ].filter(([at]) => !LISTS.test(at)),
  ),
};

/** Method names other code has too (`Set.add`, `response.json().then`): they count only right after their port. */
const COMMON = new Set(
  (
    "add allow answer audio chat clear close delete deny devices finish get history image input key link list load " +
    "message move off open order parse pin put read refresh reload remove rename request reset restore retry run save " +
    "search send set settings share show snapshot start state status stop subscribe test update view waiting write"
  ).split(" "),
);
const quote = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether a page or the phone calls it: on the port itself, on a name that holds its client, or by a name of its own. */
function inTypeScript(texts: ReadonlyMap<string, string>, port: string, method: string): boolean {
  const constant = constantOf.get(port);
  if (constant === undefined) return false;
  const onPort = new RegExp(
    `port\\(\\s*${constant}\\s*,?\\s*\\)[^;]{0,60}?[?!]?\\.\\s*${method}\\b|callPort\\(\\s*${constant}\\s*,\\s*"${method}"`,
  );
  const held = new RegExp(
    `([#\\w]+)\\s*(?::[^=\\n]+)?=\\s*(?:useMemo\\(\\s*\\(\\)\\s*=>\\s*)?\\(?[\\w.#?]*port\\(\\s*${constant}`,
    "g",
  );
  const own = COMMON.has(method) ? null : new RegExp(`\\.\\s*${method}\\s*\\(`);
  for (const [file, text] of texts) {
    if (own?.test(text) && !file.includes("/contracts/")) return true;
    if (!text.includes(constant)) continue;
    if (onPort.test(text)) return true;
    for (const [, holder = ""] of text.matchAll(held))
      if (new RegExp(`${quote(holder)}\\s*[?!]?\\.\\s*${method}\\b`).test(text)) return true;
  }
  return false;
}

/**
 * Whether the desktop app calls it: the method right after its port, by its id or the constant that holds it.
 * Workbench's parts ask through their bench (`Bench.qml`), which names the port once.
 */
function inDesktop(texts: ReadonlyMap<string, string>, port: string, method: string): boolean {
  if (port === "A0.threads") {
    const asked = new RegExp(`\\b(?:call|edit|threadEdit|post)\\("${method}"|method: "${method}"`);
    for (const [file, text] of texts)
      if (/\/(?:Bench|Workbench|Thread\w+)\.qml$/.test(file) && asked.test(text)) return true;
  }
  const names = [`"${port}"`];
  for (const text of texts.values())
    for (const [, name = ""] of text.matchAll(
      new RegExp(`const (\\w+): &str = "${quote(port)}"`, "g"),
    ))
      names.push(name);
  for (const text of texts.values())
    for (const name of names) {
      if (new RegExp(`(?<!\\w)${quote(name)}\\s*,\\s*"${method}"`).test(text)) return true;
      if (!COMMON.has(method) && text.includes(name) && text.includes(`"${method}"`)) return true;
    }
  return false;
}

/** The word in quotes, a browser's own event of that name (`abort`) aside. */
const quoted = (texts: ReadonlyMap<string, string>, word: string): boolean =>
  [...texts.values()].some((text) =>
    text.replaceAll(`EventListener("${word}"`, "").includes(`"${word}"`),
  );

/** Everything a client can ask for, and which of them does. */
export function asked(): Map<string, Readonly<Record<App, boolean>>> {
  const uses = new Map<string, Readonly<Record<App, boolean>>>();
  for (const call of CALLS) {
    // A chat's own requests to omp are listed one by one below.
    if (call === "A0.chatSession.request") continue;
    const at = call.lastIndexOf(".");
    const [port, method] = [call.slice(0, at), call.slice(at + 1)];
    uses.set(call, {
      web: inTypeScript(files.web, port, method),
      phone: inTypeScript(files.phone, port, method),
      desktop: inDesktop(files.desktop, port, method),
    });
  }
  const capabilities = new Set<string>();
  for (const [, text] of [
    ...filesUnder("packages/contracts/src", /(?<!\.test)\.ts$/),
    ...filesUnder("packages/server/src/capabilities", /(?<!\.test)\.ts$/),
  ])
    for (const [, name = ""] of text.matchAll(/"(host\.[a-z0-9-]+)"/g)) capabilities.add(name);
  for (const word of [...CHAT_HOST_METHOD_NAMES.map((name) => `omp ${name}`), ...capabilities]) {
    const name = word.replace(/^omp /, "");
    uses.set(word, {
      web: quoted(files.web, name),
      phone: quoted(files.phone, name),
      desktop: quoted(files.desktop, name),
    });
  }
  return uses;
}
