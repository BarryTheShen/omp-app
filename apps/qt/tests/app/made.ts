import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";

/**
 * Made-up data of the size and shape a person has after months of use, in the layout `openOwn` reads (`own.ts`):
 * `threads/` as a server keeps them and `chats/<id>.jsonl`. The same seed makes the same words. Its counts and lengths
 * are those of a real account; none of its words are.
 *   bun made.ts <folder> [seed]
 */
const CHATS = 12;
const THREADS = 460;
const OPEN = 25;
const SUBS = 60;
const PICTURES = 40;
const LONG_MESSAGES = 3_000;
const LONG_BYTES = 26e6;
const MOST_ENTRIES = 150;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const WORDS =
  "the a of to and in is it that for on with as this was be by at from or an are not have which one all when there out up about into than then only other new some time could these two may first way over even most after also where back any work well down should because each just those people how too little state good very make still own see long both between under never same another know while last might great year since against right used three place few without again home part small number once always next give open late early write read close change build test keep hold turn move start end show count table list line page file window button panel chat thread message answer question step release server model screen picture colour height width scroll frame memory update report check result reason cause fix measure before".split(
    " ",
  );
const FILES = [
  "src/panel.ts",
  "src/list/rows.ts",
  "packages/core/store.ts",
  "qml/Window.qml",
  "docs/notes.md",
  "test/panel.test.ts",
  "tools/build.sh",
  "README.md",
];

class Made {
  #seed: number;
  constructor(seed: number) {
    this.#seed = seed;
  }
  /** The next number in [0, 1) (mulberry32). */
  chance(): number {
    this.#seed = (this.#seed + 0x6d2b79f5) | 0;
    let t = Math.imul(this.#seed ^ (this.#seed >>> 15), 1 | this.#seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  /** A whole number from `least` to `most`; `skew` above 1 makes the small ones more common. */
  number(least: number, most: number, skew = 1): number {
    return least + Math.floor(this.chance() ** skew * (most - least + 1));
  }
  /** A length as they come: half of them under `middle`, a few many times that; between `least` and `most`. */
  size(middle: number, spread: number, least: number, most: number): number {
    const bell =
      Math.sqrt(-2 * Math.log(1 - this.chance())) * Math.cos(2 * Math.PI * this.chance());
    return Math.round(Math.min(most, Math.max(least, middle * Math.exp(spread * bell))));
  }
  one<T>(all: readonly T[]): T {
    return all[Math.floor(this.chance() * all.length)] as T;
  }
  words(count: number): string {
    return Array.from({ length: count }, () => this.one(WORDS)).join(" ");
  }
  title(): string {
    const words = this.words(this.number(3, 12));
    return `${words[0]?.toUpperCase()}${words.slice(1)}`.slice(0, 80).trim();
  }
  /** A sentence with what people write in one: code, bold words, a link. */
  sentence(): string {
    const parts = this.words(this.number(6, 22)).split(" ");
    const at = this.number(1, parts.length - 2);
    const kind = this.chance();
    if (kind < 0.18) parts[at] = `\`${this.one(FILES)}\``;
    else if (kind < 0.34) parts[at] = `**${parts[at]} ${parts[at + 1]}**`;
    else if (kind < 0.42)
      parts[at] = `[${parts[at]} ${parts[at + 1]}](https://example.com/${this.number(1, 999)})`;
    else if (kind < 0.46) parts[at] = `*${parts[at]}*`;
    const text = parts.join(" ");
    return `${text[0]?.toUpperCase()}${text.slice(1)}.`;
  }
  code(lines: number): string {
    return Array.from({ length: lines }, (_, at) => {
      const [a, b, c] = [this.one(WORDS), this.one(WORDS), this.one(WORDS)];
      return at % 5 === 4
        ? "}"
        : at % 5 === 0
          ? `function ${a}${at}(${b}: string) {`
          : `  const ${a} = ${b}(${c}, ${this.number(1, 900)}); // ${this.words(4)}`;
    }).join("\n");
  }
  table(rows: number): string {
    const columns = this.number(2, 5);
    const row = (cell: () => string) => `| ${Array.from({ length: columns }, cell).join(" | ")} |`;
    return [
      row(() => this.words(2)),
      row(() => "---"),
      ...Array.from({ length: rows }, () => row(() => this.words(this.number(1, 9)))),
    ].join("\n");
  }
  /** Markdown of about `length` characters. */
  markdown(length: number): string {
    const parts: string[] = [];
    let has = 0;
    while (has < length) {
      const kind = this.chance();
      const left = length - has;
      let part: string;
      if (kind < 0.12 && left > 300) part = this.table(this.number(2, 9));
      else if (kind < 0.32)
        part = Array.from({ length: this.number(2, 6) }, (_, at) =>
          kind < 0.22 ? `${at + 1}. ${this.sentence()}` : `- ${this.sentence()}`,
        ).join("\n");
      else if (kind < 0.38 && left > 200)
        part = `\`\`\`ts\n${this.code(this.number(3, 16))}\n\`\`\``;
      else if (kind < 0.42) part = `## ${this.title()}`;
      else if (kind < 0.45) part = `> ${this.sentence()}`;
      else part = Array.from({ length: this.number(1, 4) }, () => this.sentence()).join(" ");
      if (has === 0 && kind < 0.45) part = `${this.sentence()}\n\n${part}`;
      parts.push(part);
      has += part.length + 2;
    }
    return parts.join("\n\n");
  }
  /** Plain output, as a command's. */
  output(length: number): string {
    const lines: string[] = [];
    for (let has = 0; has < length; ) {
      const line = `${this.one(FILES)}:${this.number(1, 900)}: ${this.words(this.number(3, 14))}`;
      lines.push(line);
      has += line.length + 1;
    }
    return lines.join("\n");
  }
  hex(length: number): string {
    return Array.from({ length }, () => this.number(0, 15).toString(16)).join("");
  }
  /** A PNG of about `bytes` bytes: blocks of colour, as a screenshot has, and grain for the rest of its size. */
  picture(bytes: number): Buffer {
    const width = this.number(900, 2_000);
    const height = this.number(500, 1_300);
    const raw = Buffer.alloc((width * 3 + 1) * height);
    const blocks = Array.from({ length: 24 }, () => [
      this.number(0, width),
      this.number(0, height),
      this.number(40, 700),
      this.number(20, 300),
      this.number(0, 0xffffff),
    ]);
    const grain = Math.min(height, Math.ceil(bytes / (width * 3)));
    for (let y = 0; y < height; y += 1) {
      const line = y * (width * 3 + 1) + 1;
      raw.fill(24, line, line + width * 3);
      for (const [x = 0, top = 0, w = 0, h = 0, color = 0] of blocks)
        if (y >= top && y < top + h)
          for (let at = x; at < Math.min(width, x + w); at += 1)
            raw.writeUIntBE(color, line + at * 3, 3);
      if (y < grain) for (let at = 0; at < width * 3; at += 1) raw[line + at] = this.number(0, 255);
    }
    const part = (type: string, data: Buffer): Buffer => {
      const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
      const out = Buffer.alloc(8 + body.length);
      out.writeUInt32BE(data.length, 0);
      body.copy(out, 4);
      out.writeUInt32BE(crc32(body), 4 + body.length);
      return out;
    };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(width, 0);
    head.writeUInt32BE(height, 4);
    head.set([8, 2, 0, 0, 0], 8);
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      part("IHDR", head),
      part("IDAT", deflateSync(raw)),
      part("IEND", Buffer.alloc(0)),
    ]);
  }
}

const jsonl = (lines: readonly object[]): string =>
  `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;
const chatId = (at: number): string =>
  `01a0c${String(at).padStart(3, "0")}-0000-7000-8000-00000000000a`;

/** One thread's entries; `length` is how many. */
function threadLines(
  made: Made,
  options: {
    owner: string;
    chat: string;
    parent?: string;
    open: boolean;
    length: number;
    ended: number;
    heavy: boolean;
  },
  picture: (entry: string) => object | undefined,
): object[] {
  const { owner, chat, parent, open, length, ended, heavy } = options;
  const agent = { kind: "chat", threadId: owner, title: chat };
  const person = { kind: "person" };
  const every = made.number(2, 90) * MINUTE;
  const at = (n: number): number => ended - (length - n) * every;
  const steps = Array.from({ length: made.number(3, 9) }, () => made.words(made.number(2, 6)));
  const lines: object[] = [
    {
      type: "created",
      id: "e1",
      at: at(1),
      by: parent === undefined && made.chance() < 0.6 ? person : agent,
      title: made.title(),
      kind: made.one(["bug", "feature", "task", "question"]),
      text: made.markdown(made.number(60, 1_600, 2)),
      owner,
      ...(parent === undefined ? {} : { parent }),
    },
  ];
  let waiting: { ask: string; ids: string[] } | undefined;
  let done = 0;
  while (lines.length < length) {
    const n = lines.length + 1;
    const head = { id: `e${n}`, at: at(n) };
    if (waiting !== undefined) {
      const { ask, ids } = waiting;
      for (const questionId of ids)
        lines.push({
          ...head,
          id: `e${lines.length + 1}`,
          type: "answer",
          by: person,
          ask,
          questionId,
          answer: { picked: ["Yes, do it that way"], skipped: false },
        });
      lines.push({
        ...head,
        id: `e${lines.length + 1}`,
        type: "sent",
        by: person,
        ask,
        questionIds: ids,
      });
      waiting = undefined;
      continue;
    }
    const kind = made.chance();
    if (n === length && !open) lines.push({ ...head, type: "state", by: agent, state: "closed" });
    else if (kind < 0.1 && (n < length - 4 || open)) {
      const ids = Array.from({ length: made.number(1, 3, 2) }, (_, q) => `q${q + 1}`);
      lines.push({
        ...head,
        type: "question",
        by: agent,
        questions: ids.map((id) => ({
          id,
          header: made.words(2),
          question: `${made.title()}?`,
          context: made.markdown(made.number(100, 900, 2)),
          options: ["Yes, do it that way", "No, leave it", "Later"].map((label) => ({
            label,
            description: made.sentence(),
          })),
          multi: false,
          recommended: 0,
        })),
      });
      waiting = { ask: head.id, ids };
    } else if (kind < 0.2) {
      const image = picture(head.id);
      lines.push({
        ...head,
        type: "message",
        by: person,
        text: made.sentence(),
        ...(image === undefined ? {} : { images: [image] }),
      });
    } else if (kind < 0.24)
      lines.push({ ...head, type: "tags", by: agent, tags: [made.one(WORDS), made.one(WORDS)] });
    else if (kind < 0.27)
      lines.push({
        ...head,
        type: "link",
        by: agent,
        link: { kind: "url", url: `https://example.com/${n}`, title: made.words(4) },
      });
    else {
      if (done < steps.length && made.chance() < 0.4) done += 1;
      lines.push({
        ...head,
        type: "update",
        by: agent,
        text: made.markdown(heavy ? made.number(400, 1_200) : made.size(800, 0.6, 200, 6_000)),
        progress: { done, total: steps.length, steps },
      });
    }
  }
  return lines;
}

/** One chat's file: turns of a question, thinking, tool calls with their output, and a reply, of about `bytes` bytes. */
function chatLines(
  made: Made,
  id: string,
  title: string,
  messages: number,
  bytes: number,
): object[] {
  const each = bytes / messages;
  const start = Date.UTC(2026, 9, 29, 5, 48);
  let clock = start;
  let last: string | null = null;
  const stamp = (): string => new Date(clock).toISOString();
  const lines: object[] = [
    { type: "session", version: 3, id, timestamp: stamp(), cwd: "@@FOLDER@@", title },
  ];
  const put = (message: object): void => {
    clock += made.number(1, 40) * 1_000;
    const entry = `e${String(lines.length).padStart(6, "0")}`;
    lines.push({
      type: "message",
      id: entry,
      parentId: last,
      timestamp: stamp(),
      message: { ...message, timestamp: clock },
    });
    last = entry;
  };
  const text = (words: string) => ({ type: "text", text: words });
  const reply = (content: object[], stopReason: string): void =>
    put({
      role: "assistant",
      content,
      api: "openai-completions",
      provider: "fake",
      model: "fake-model",
      usage: {
        input: made.number(100, 9_000),
        output: made.number(50, 2_000),
        cacheRead: made.number(10_000, 200_000),
        cacheWrite: 0,
        totalTokens: 9_000,
        cost: { input: 0.01, output: 0.02, cacheRead: 0.01, cacheWrite: 0, total: 0.04 },
      },
      stopReason,
      duration: made.number(900, 40_000),
      ttft: made.number(300, 4_000),
    });
  const tasks = Array.from({ length: 12 }, () => made.words(6));
  let ticked = 0;
  const step = (call: string): { name: string; args: object; said: string; details: object } => {
    const kind = made.chance();
    const file = made.one(FILES);
    const size = Math.round(each * 2);
    if (kind < 0.42) {
      const said = made.output(made.number(80, size * 4, 2));
      return {
        name: "bash",
        args: { command: `${made.words(5)} | grep ${made.one(WORDS)}`, i: made.words(4) },
        said,
        details: { timeoutSeconds: 300, wallTimeMs: made.number(20, 90_000), exitCode: 0 },
      };
    }
    if (kind < 0.6) {
      const before = made.code(made.number(20, Math.max(24, size / 70)));
      const after = before.replace(/const (\w+)/, "const changed");
      return {
        name: "edit",
        args: { path: file, i: made.words(4), input: made.code(made.number(4, 30)) },
        said: `Edited ${file}`,
        details: {
          diff: `-1|${made.code(3).split("\n")[1]}\n+1|${made.code(3).split("\n")[1]}\n 2|${made.words(6)}`,
          firstChangedLine: 1,
          op: "update",
          path: file,
          oldText: before,
          newText: after,
        },
      };
    }
    if (kind < 0.76)
      return {
        name: "read",
        args: { path: file, i: made.words(4) },
        said: made.output(made.number(400, size * 3, 2)),
        details: { resolvedPath: `@@FOLDER@@/${file}` },
      };
    if (kind < 0.84)
      return {
        name: "write",
        args: { path: file, i: made.words(4), content: made.code(made.number(10, 200, 2)) },
        said: `Wrote ${file}`,
        details: { resolvedPath: `@@FOLDER@@/${file}` },
      };
    if (kind < 0.9) {
      ticked = (ticked + 1) % (tasks.length + 1);
      return {
        name: "todo",
        args: { op: "done", task: tasks[Math.max(0, ticked - 1)] },
        said: `${ticked} of ${tasks.length} done`,
        details: {
          op: "done",
          phases: [
            {
              name: "The work",
              tasks: tasks.map((content, at) => ({
                content,
                status: at < ticked ? "completed" : at === ticked ? "in_progress" : "pending",
              })),
            },
          ],
          storage: "session",
        },
      };
    }
    if (kind < 0.96)
      return {
        name: "grep",
        args: { pattern: made.one(WORDS), i: made.words(4) },
        said: made.output(made.number(200, 6_000, 2)),
        details: { matchCount: 12, fileCount: 3, files: FILES.slice(0, 3), truncated: false },
      };
    const child = `Helper${made.number(1, 40)}`;
    const report = made.markdown(made.number(400, 3_000));
    return {
      name: "task",
      args: { agent: "task", tasks: [{ id: child, task: made.markdown(500) }] },
      said: report,
      details: {
        projectAgentsDir: null,
        totalDurationMs: made.number(10_000, 900_000),
        results: [
          {
            index: 0,
            id: child,
            agent: "task",
            agentSource: "bundled",
            task: made.sentence(),
            exitCode: 0,
            output: report,
            stderr: "",
            truncated: false,
            durationMs: 90_000,
            tokens: 40_000,
            requests: 12,
          },
        ],
        call,
      },
    };
  };
  let pictures = 0;
  while (lines.length <= messages) {
    const content: object[] = [text(made.markdown(made.number(20, 700, 2)))];
    if (messages === LONG_MESSAGES && pictures < PICTURES / 4 && made.chance() < 0.08) {
      pictures += 1;
      const data = made.picture(made.number(20_000, 300_000, 2)).toString("base64");
      content.push({ type: "image", data, mimeType: "image/png" });
    }
    put({ role: "user", content });
    for (let turn = made.number(0, 45, 2); turn > 0 && lines.length < messages; turn -= 1) {
      const id = `call_${lines.length}`;
      const { name, args, said, details } = step(id);
      reply(
        [
          ...(made.chance() < 0.7
            ? [{ type: "thinking", thinking: made.markdown(made.number(80, 1_600, 2)) }]
            : []),
          ...(made.chance() < 0.2 ? [text(made.sentence())] : []),
          { type: "toolCall", id, name, arguments: args },
        ],
        "toolUse",
      );
      put({
        role: "toolResult",
        toolCallId: id,
        toolName: name,
        content: [text(said)],
        details,
        isError: false,
      });
    }
    reply([text(made.markdown(made.number(200, 5_000, 2)))], "stop");
  }
  return lines;
}

/** What the chats' folder holds: short and long, plain, code and Markdown. */
export function madeFiles(seed = 1): Record<string, string> {
  const made = new Made(seed);
  const rows = Array.from({ length: 6_000 }, (_, id) => ({ id, name: made.title() }));
  return {
    "README.md": `# Read me\n\n${made.markdown(1_500)}\n`,
    "plan.md": `# The plan\n\n${made.markdown(90_000)}\n`,
    "long.ts": `${made.code(4_000)}\n`,
    "short.ts": `${made.code(60)}\n`,
    "output.log": `${made.output(400_000)}\n`,
    "rows.json": `${JSON.stringify(rows, null, 2)}\n`,
  };
}

/** Writes it all into `folder`. */
export function make(folder: string, seed = 1): void {
  const made = new Made(seed);
  const threads = join(folder, "threads");
  mkdirSync(threads, { recursive: true });
  mkdirSync(join(folder, "chats"), { recursive: true });
  const chats = Array.from({ length: CHATS }, (_, at) => ({
    id: chatId(at),
    title: at === 0 ? "The long chat" : `${made.title()} ${at}`,
  }));
  for (const [at, { id, title }] of chats.entries()) {
    const messages = at === 0 ? LONG_MESSAGES : made.number(20, 400, 2);
    const lines = chatLines(made, id, title, messages, at === 0 ? LONG_BYTES : messages * 5_000);
    writeFileSync(join(folder, "chats", `${id}.jsonl`), jsonl(lines));
  }
  const now = Date.now();
  const seen: Record<string, number> = {};
  const names: string[] = [];
  let pictures = PICTURES / 4;
  for (let at = 0; at < THREADS; at += 1) {
    const id = `made${String(at).padStart(4, "0")}${made.hex(4)}`;
    names.push(id);
    // Most are one chat's, as a chat that has gone on for months has them; the open ones are spread over the row.
    const chat = chats[made.chance() < 0.65 ? 0 : made.number(1, CHATS - 1)] ?? {
      id: "",
      title: "",
    };
    const open = at % Math.floor(THREADS / OPEN) === 0 && at / Math.floor(THREADS / OPEN) < OPEN;
    const sub = at > 40 && at % Math.floor(THREADS / SUBS) === 3;
    const heavy = at === 40;
    const length = heavy ? MOST_ENTRIES : made.size(open ? 14 : 8, 0.85, 2, 110);
    const ended =
      now - (open ? made.number(1, 3 * 24 * 60) * MINUTE : made.number(1, 60, 1.5) * DAY);
    const lines = threadLines(
      made,
      {
        owner: chat.id,
        chat: chat.title,
        ...(sub ? { parent: names[at - 3] as string } : {}),
        open,
        length,
        ended,
        heavy,
      },
      (entry) => {
        if (pictures >= PICTURES) return undefined;
        pictures += 1;
        const bytes = made.picture(made.number(20_000, 300_000, 2));
        const name = `${entry}-1.png`;
        mkdirSync(join(threads, `${id}.files`), { recursive: true });
        writeFileSync(join(threads, `${id}.files`, name), bytes);
        return { name, mimeType: "image/png", bytes: bytes.length };
      },
    );
    writeFileSync(join(threads, `${id}.jsonl`), jsonl(lines));
    if (made.chance() < 0.85) seen[id] = ended;
  }
  writeFileSync(join(threads, "seen.json"), JSON.stringify(seen));
}

if (import.meta.main) {
  const [folder, seed] = process.argv.slice(2);
  if (folder === undefined) throw new Error("made.ts <folder> [seed]");
  make(folder, Number(seed ?? 1));
}
