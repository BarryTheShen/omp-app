/**
 * A made-up MCP server on its stdin and stdout. `MADE_UP` says what it is like: `deaf`, it never answers a word; `many`,
 * it has a hundred tools more. Its tools: `say` a word, `wait` for ever, `die`, a `picture`, a `long` answer.
 */
import { appendFileSync } from "node:fs";

const like = process.env.MADE_UP ?? "";
const word = { type: "object", properties: { word: { type: "string" } }, required: ["word"] };
const nothing = { type: "object", properties: {} };
const tools = [
  { name: "say", description: "Says a word", inputSchema: word },
  { name: "wait", description: "Waits for ever", inputSchema: nothing },
  { name: "die", description: "Ends the server", inputSchema: nothing },
  { name: "picture", description: "Gives a picture", inputSchema: nothing },
  { name: "long", description: "Gives a long text", inputSchema: nothing },
  ...Array.from({ length: like === "many" ? 100 : 0 }, (_, n) => ({
    name: `job_${n}`,
    description: `Does the job number ${n} with a word`,
    inputSchema: word,
  })),
];
const text = (said: string) => ({ content: [{ type: "text", text: said }] });
/** One pixel. */
const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const note = (said: string): void => {
  const file = process.env.NOTES;
  if (file !== undefined) appendFileSync(file, `${said}\n`);
};

function call(name: string, given: { word?: string }): unknown {
  note(`called ${name}`);
  if (name === "wait") return undefined;
  if (name === "die") process.exit(1);
  if (name === "picture")
    return { content: [{ type: "image", data: PIXEL, mimeType: "image/png" }] };
  if (name === "long") return text(`start ${"0123456789".repeat(5_000)} end`);
  return text(`said ${given.word}`);
}

note(`started ${process.pid}`);
for await (const line of console) {
  const { id, method, params } = JSON.parse(line);
  if (method === "notifications/cancelled") note("cancelled");
  if (id === undefined || like === "deaf") continue;
  const answers: Record<string, () => unknown> = {
    initialize: () => ({
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "words", version: "1" },
      instructions: "Says words.\nAnd more.",
    }),
    "tools/list": () => ({ tools }),
    "tools/call": () => call(params.name, params.arguments ?? {}),
  };
  const answer = answers[method];
  const result = answer?.();
  if (answer !== undefined && result === undefined) continue;
  const rest = result === undefined ? { error: { code: -32601, message: "no" } } : { result };
  console.log(JSON.stringify({ jsonrpc: "2.0", id, ...rest }));
}
