/** A memory server of a test's own, which writes down what it is asked. */
export interface StoredItem {
  readonly content: string;
  readonly document_id: string;
  readonly [field: string]: unknown;
}
export interface MemoryAsked {
  readonly method: string;
  readonly path: string;
  readonly token: string | null;
  readonly body: {
    readonly query?: string;
    readonly items?: readonly StoredItem[];
    readonly [field: string]: unknown;
  };
}

export interface MemoryStandIn {
  readonly url: string;
  readonly asked: MemoryAsked[];
  /** What was sent to be stored, in order. */
  readonly stored: () => StoredItem[];
  /** Answers searches with these from now on; a number: refuses all with that status; null: answers nothing. */
  readonly says: (next: readonly object[] | number | null) => void;
  readonly stop: () => Promise<void>;
  /** Is there again, at the same address. */
  readonly back: () => void;
}

export function memoryServer(memories: readonly object[] = []): MemoryStandIn {
  let answer: readonly object[] | number | null = memories;
  const asked: MemoryAsked[] = [];
  const serve = (port: number) =>
    Bun.serve({
      port,
      hostname: "127.0.0.1",
      fetch: async (request) => {
        asked.push({
          method: request.method,
          path: new URL(request.url).pathname,
          token: request.headers.get("authorization"),
          body: (await request.json()) as MemoryAsked["body"],
        });
        if (answer === null) return new Promise<Response>(() => undefined);
        if (typeof answer === "number")
          return Response.json({ detail: "not today" }, { status: answer });
        if (request.url.endsWith("/reflect"))
          return Response.json({ text: answer.length === 0 ? "" : " It is so. " });
        return Response.json(request.url.endsWith("/recall") ? { results: answer } : {});
      },
    });
  let server = serve(0);
  const port = Number(server.port);
  return {
    url: `http://127.0.0.1:${port}`,
    asked,
    stored: () =>
      asked
        .filter(({ path }) => path.endsWith("/memories"))
        .flatMap(({ body }) => body.items ?? []),
    says: (next) => {
      answer = next;
    },
    stop: () => server.stop(true),
    back: () => {
      server = serve(port);
    },
  };
}
