import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeOAuthMcp {
  /** The MCP endpoint, as configured in omp. */
  readonly url: string;
  /** The tokens the fake gave out. */
  readonly tokens: string[];
  close(): Promise<void>;
}

const readBody = (request: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => resolve(body));
    request.on("error", reject);
  });

/**
 * An MCP server over HTTP behind OAuth: its metadata, registration, token, and the endpoint that wants the token. Its one
 * tool, `echo`, says `made-up answer`.
 */
export async function startFakeOAuthMcp(): Promise<FakeOAuthMcp> {
  const tokens: string[] = [];
  let origin = "";
  const json = (response: ServerResponse, status: number, value: unknown): void => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(value));
  };
  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const url = new URL(request.url ?? "/", origin);
    const body = await readBody(request);
    if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) {
      json(response, 200, { resource: `${origin}/mcp`, authorization_servers: [origin] });
      return;
    }
    if (
      url.pathname.startsWith("/.well-known/oauth-authorization-server") ||
      url.pathname.startsWith("/.well-known/openid-configuration")
    ) {
      json(response, 200, {
        issuer: origin,
        authorization_endpoint: `${origin}/authorize`,
        token_endpoint: `${origin}/token`,
        registration_endpoint: `${origin}/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
      });
      return;
    }
    if (url.pathname === "/register" && request.method === "POST") {
      const registration = JSON.parse(body === "" ? "{}" : body) as { redirect_uris?: string[] };
      json(response, 201, {
        client_id: "fake-client",
        redirect_uris: registration.redirect_uris ?? [],
        token_endpoint_auth_method: "none",
      });
      return;
    }
    if (url.pathname === "/token" && request.method === "POST") {
      const form = new URLSearchParams(body);
      if (form.get("grant_type") === "authorization_code" && form.get("code") === "fake-code") {
        tokens.push("fake-token");
        json(response, 200, { access_token: "fake-token", token_type: "Bearer", expires_in: 3600 });
      } else {
        json(response, 400, { error: "invalid_grant" });
      }
      return;
    }
    if (url.pathname === "/mcp") {
      if (request.headers.authorization !== "Bearer fake-token") {
        response.writeHead(401, {
          "WWW-Authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
        });
        response.end();
        return;
      }
      if (request.method !== "POST") {
        response.writeHead(405);
        response.end();
        return;
      }
      const message = JSON.parse(body) as {
        id?: number | string;
        method: string;
        params?: { protocolVersion?: string };
      };
      if (message.id === undefined) {
        response.writeHead(202);
        response.end();
        return;
      }
      const result =
        message.method === "initialize"
          ? {
              protocolVersion: message.params?.protocolVersion ?? "2025-03-26",
              capabilities: { tools: {} },
              serverInfo: { name: "fixture-oauth", version: "1.0.0" },
            }
          : message.method === "tools/list"
            ? {
                tools: [
                  {
                    name: "echo",
                    description: "Echo input.",
                    inputSchema: { type: "object", properties: {} },
                  },
                ],
              }
            : message.method === "tools/call"
              ? { content: [{ type: "text", text: "made-up answer" }] }
              : {};
      json(response, 200, { jsonrpc: "2.0", id: message.id, result });
      return;
    }
    response.writeHead(404);
    response.end();
  };
  const server = createServer((request, response) => {
    void handle(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: `${origin}/mcp`,
    tokens,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
