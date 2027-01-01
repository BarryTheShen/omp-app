/** A model on this computer, in place of a real one: it answers as the test says, and keeps every request. */
export interface Call {
  readonly name: string;
  readonly args: object;
}

export interface Reply {
  readonly text?: string;
  readonly calls?: readonly Call[];
  /** The tokens the request had, as the provider counts them. */
  readonly tokens?: number;
  /** How many of them it had at hand from the request before. */
  readonly cached?: number;
  /** It is refused with this. */
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  /** What it is refused with, as this provider writes it. */
  readonly body?: object;
  /** What it is refused with where it asked over a socket. */
  readonly event?: object;
  /** How long it takes before the first word, and for each one after. */
  readonly after?: number;
  readonly each?: number;
}

interface Part {
  readonly type: string;
  readonly text?: string;
  readonly image_url?: { readonly url: string };
}

export interface Asked {
  readonly at: number;
  readonly token: string;
  readonly body: {
    readonly model: string;
    readonly messages: readonly {
      readonly role: string;
      readonly content?: string | null | readonly Part[];
      readonly tool_calls?: readonly {
        readonly id: string;
        readonly function: { readonly name: string; readonly arguments: string };
      }[];
      readonly tool_call_id?: string;
    }[];
    readonly tools?: readonly { readonly function: { readonly name: string } }[];
    readonly tool_choice?: unknown;
    /** By what the provider finds what it has stored of the chat. */
    readonly prompt_cache_key?: string;
  };
  /** The messages in a line each: `user hello [picture]`, `assistant → bash`, `tool ok`; the instructions as `system`. */
  readonly lines: readonly string[];
}

const textOf = (content: string | null | undefined | readonly Part[]): string =>
  typeof content === "string"
    ? content
    : (content ?? [])
        .map(({ type, text }) =>
          type === "text" ? text : type === "image_url" ? "[picture]" : type,
        )
        .join(" ");

function linesOf({ messages = [] }: Asked["body"]): string[] {
  return messages.map(({ role, content, tool_calls = [] }) => {
    if (role === "system" || role === "developer") return "system";
    const calls = tool_calls.map((call) => `→ ${call.function.name}`);
    return [role, textOf(content), ...calls].filter((part) => part !== "").join(" ");
  });
}

const PAGE = `<html><head><title>Trees</title></head><body><article><h1>Trees</h1>${"<p>A tree has leaves, and in autumn it loses them all again.</p>".repeat(20)}</article></body></html>`;

/** `name`: the name it finds for each chat, whose requests are kept apart (`named`). */
export function startModel(
  answer: (asked: Asked, nth: number) => Reply | Promise<Reply>,
  name = "none",
) {
  const asked: Asked[] = [];
  const named: Asked[] = [];
  let answers = answer;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    websocket: {
      // OpenAI's Codex asks over a socket.
      message: async (socket, said) => {
        const body = JSON.parse(String(said)) as Asked["body"];
        const one: Asked = { at: Date.now(), token: "", body, lines: [] };
        asked.push(one);
        socket.send(JSON.stringify((await answers(one, asked.length)).event ?? {}));
      },
    },
    fetch: async (request, server) => {
      if (server.upgrade(request)) return undefined;
      if (request.method === "GET")
        return new Response(PAGE, { headers: { "content-type": "text/html" } });
      // Packed, where a provider's own way of asking packs it: what it says is not read then.
      const body = (await request.json().catch(() => ({}))) as Asked["body"];
      const one: Asked = {
        at: Date.now(),
        token: request.headers.get("authorization")?.replace("Bearer ", "") ?? "",
        body,
        lines: linesOf(body),
      };
      const names = JSON.stringify(body.messages?.[0] ?? "").includes("You name the chats");
      (names ? named : asked).push(one);
      const reply = names ? { text: `<title>${name}</title>` } : await answers(one, asked.length);
      if (reply.status !== undefined) {
        const { status, headers = {} } = reply;
        const body = reply.body ?? { error: { message: reply.text ?? "no" } };
        return Response.json(body, { status, headers });
      }
      return new Response(stream(reply), { headers: { "content-type": "text/event-stream" } });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/v1`,
    asked,
    named,
    /** Answers otherwise from now on. */
    says: (next: typeof answer): void => {
      answers = next;
    },
    stop: () => server.stop(true),
  };
}

async function* stream({
  text = "",
  calls = [],
  tokens = 10,
  cached = 0,
  after = 0,
  each = 0,
}: Reply) {
  const chunk = (more: object): string =>
    `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", model: "m", created: 0, ...more })}\n\n`;
  const delta = (delta: object, finish_reason: string | null = null) =>
    chunk({ choices: [{ index: 0, delta, finish_reason }] });
  await Bun.sleep(after);
  yield delta({ role: "assistant" });
  for (const word of text.split(/(?<=\s)/)) {
    if (word !== "") yield delta({ content: word });
    if (each > 0) await Bun.sleep(each);
  }
  for (const [index, { name, args }] of calls.entries())
    yield delta({
      tool_calls: [
        {
          index,
          id: `call_${crypto.randomUUID().slice(0, 8)}`,
          type: "function",
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    });
  yield delta({}, calls.length > 0 ? "tool_calls" : "stop");
  yield chunk({
    choices: [],
    usage: {
      prompt_tokens: tokens,
      prompt_tokens_details: { cached_tokens: cached },
      completion_tokens: 1,
      total_tokens: tokens + 1,
    },
  });
  yield "data: [DONE]\n\n";
}

/** Which request makes a summary: of what was, or of the turn under way as far as it has come. */
export const isSummary = (lines: readonly string[]): boolean =>
  lines.some((line) => /<conversation>|^user # Conversation/.test(line));
