import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { type AddressInfo, connect, type Socket } from "node:net";

/**
 * Stands between a page and the app's server, at an address of its own: a file can be held on its way, answered with an
 * error, or changed, also where the page's service worker asks for it, which a test's `page.route` does not see in every
 * engine. What it does to a path goes on until the test says otherwise.
 */
export class Between {
  readonly #server: Server;
  readonly #port: number;
  readonly #sockets = new Set<Socket>();
  readonly #rules: Rule[] = [];

  private constructor(port: number) {
    this.#port = port;
    this.#server = createServer((request, response) => void this.#pass(request, response));
    this.#server.on("connection", (socket) => this.#keep(socket));
    this.#server.on("upgrade", (request, socket, head) =>
      this.#link(request, socket as Socket, head),
    );
  }

  /** `port`: where the app's server listens, on this machine. */
  static async start(port: number): Promise<Between> {
    const between = new Between(port);
    await new Promise<void>((resolve) => between.#server.listen(0, "127.0.0.1", resolve));
    return between;
  }

  /** The address a page is opened at. */
  get host(): string {
    return `127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  /** Files of this path are on their way until `letGo`; `asked` settles once one is. */
  hold(path: RegExp): { readonly asked: Promise<void>; readonly letGo: () => void } {
    let letGo = (): void => undefined;
    const free = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    const asked = this.#rule({ path, held: free });
    return { asked, letGo };
  }

  /** Files of this path are answered with `status`, until `stop`; `asked` settles once one was. */
  refuse(
    path: RegExp,
    status: number,
  ): { readonly asked: Promise<void>; readonly stop: () => void } {
    const rule = { path, status };
    const asked = this.#rule(rule);
    return { asked, stop: () => void this.#rules.splice(this.#rules.indexOf(rule), 1) };
  }

  /** Files of this path reach the page as `change` makes them. */
  change(path: RegExp, change: (text: string) => string): void {
    void this.#rule({ path, change });
  }

  async close(): Promise<void> {
    for (const socket of this.#sockets) socket.destroy();
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
  }

  #rule(rule: Rule): Promise<void> {
    return new Promise((resolve) => {
      rule.asked = resolve;
      this.#rules.push(rule);
    });
  }

  #keep(socket: Socket): void {
    this.#sockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.on("close", () => this.#sockets.delete(socket));
  }

  /** The request's headers as the server takes them: it lets in only its own address. */
  #headers(headers: IncomingHttpHeaders): IncomingHttpHeaders {
    const own = `127.0.0.1:${this.#port}`;
    return {
      ...headers,
      host: own,
      ...(headers.origin === undefined ? {} : { origin: `http://${own}` }),
    };
  }

  async #pass(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const path = request.url ?? "/";
    const rules = this.#rules.filter((rule) => rule.path.test(path));
    for (const rule of rules) rule.asked?.();
    for (const rule of rules) await rule.held;
    const status = rules.find((rule) => rule.status !== undefined)?.status;
    if (status !== undefined) {
      response.writeHead(status).end();
      return;
    }
    const changes = rules.flatMap((rule) => rule.change ?? []);
    const headers = this.#headers(request.headers);
    // A text to change comes as it is, and whole: not "unchanged since you asked".
    if (changes.length > 0)
      for (const name of ["accept-encoding", "if-none-match", "if-modified-since"])
        delete headers[name];
    const up = httpRequest(
      { host: "127.0.0.1", port: this.#port, method: request.method, path, headers },
      (answer) => {
        if (changes.length === 0) {
          response.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(response);
          return;
        }
        const parts: Buffer[] = [];
        answer.on("data", (part: Buffer) => parts.push(part));
        answer.on("end", () => {
          const text = changes.reduce(
            (now, change) => change(now),
            Buffer.concat(parts).toString("utf8"),
          );
          const { etag: _, "content-length": __, ...rest } = answer.headers;
          response.writeHead(answer.statusCode ?? 502, rest).end(text);
        });
      },
    );
    up.on("error", () => response.destroy());
    request.pipe(up);
  }

  /** The page's link: its first lines with the server's own address, then all of it as it comes. */
  #link(request: IncomingMessage, socket: Socket, head: Buffer): void {
    const up = connect(this.#port, "127.0.0.1", () => {
      const lines = Object.entries(this.#headers(request.headers)).map(
        ([name, value]) => `${name}: ${String(value)}`,
      );
      up.write(`GET ${request.url ?? "/"} HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n`);
      up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    this.#keep(up);
    socket.on("close", () => up.destroy());
    up.on("close", () => socket.destroy());
  }
}

interface Rule {
  readonly path: RegExp;
  readonly held?: Promise<void>;
  readonly status?: number;
  readonly change?: (text: string) => string;
  asked?: () => void;
}
