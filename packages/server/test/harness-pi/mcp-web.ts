/** A made-up MCP server on the web that lets in only who is signed in, with its own sign-in: tokens that run out. */
export function webServer({ lastsS = 3_600 }: { readonly lastsS?: number } = {}) {
  let count = 0;
  /** Tokens to call with, by when they run out; and those to renew them with. */
  const good = new Map<string, number>();
  const renewals = new Set<string>();
  const seen = { renewed: 0, refused: 0, calls: 0 };
  const token = () => {
    const [access_token, refresh_token] = [`made-access-${++count}`, `made-refresh-${count}`];
    good.set(access_token, Date.now() + lastsS * 1_000);
    renewals.add(refresh_token);
    return { access_token, refresh_token, token_type: "Bearer", expires_in: lastsS };
  };
  const json = (value: unknown, status = 200, headers = {}) =>
    Response.json(value as object, { status, headers });
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const { pathname, searchParams, origin } = new URL(request.url);
      if (pathname.startsWith("/.well-known/oauth-protected-resource"))
        return json({ resource: `${origin}/mcp`, authorization_servers: [origin] });
      if (pathname.startsWith("/.well-known/"))
        return json({
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          registration_endpoint: `${origin}/register`,
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          grant_types_supported: ["authorization_code", "refresh_token"],
        });
      if (pathname === "/register")
        return json({ ...((await request.json()) as object), client_id: "made-client" }, 201);
      if (pathname === "/authorize") {
        const back = new URL(searchParams.get("redirect_uri") ?? "");
        back.searchParams.set("code", "made-code");
        back.searchParams.set("state", searchParams.get("state") ?? "");
        return Response.redirect(back.href);
      }
      if (pathname === "/token") {
        const form = new URLSearchParams(await request.text());
        if (form.get("grant_type") !== "refresh_token") return json(token());
        // Each renews once, as with many a provider: a second program that used the old one would be signed out.
        if (!renewals.delete(form.get("refresh_token") ?? ""))
          return json({ error: "invalid_grant" }, 400);
        seen.renewed++;
        return json(token());
      }
      const bearer = request.headers.get("authorization")?.replace("Bearer ", "") ?? "";
      if ((good.get(bearer) ?? 0) < Date.now()) {
        seen.refused++;
        const where = `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`;
        return json({ error: "sign in" }, 401, { "www-authenticate": where });
      }
      if (request.method !== "POST") return new Response(null, { status: 405 });
      const { id, method, params } = (await request.json()) as {
        id?: number;
        method: string;
        params: { arguments?: { word?: string } };
      };
      if (id === undefined) return new Response(null, { status: 202 });
      const schema = { type: "object", properties: { word: { type: "string" } } };
      if (method === "tools/call") seen.calls++;
      const answers: Record<string, unknown> = {
        initialize: {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "web", version: "1" },
        },
        "tools/list": { tools: [{ name: "ask", description: "Asks", inputSchema: schema }] },
        "tools/call": { content: [{ type: "text", text: `asked ${params?.arguments?.word}` }] },
      };
      const result = answers[method];
      return json({
        jsonrpc: "2.0",
        id,
        ...(result === undefined ? { error: { code: -32601, message: "no" } } : { result }),
      });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/mcp`,
    seen,
    /** Signs everybody out. */
    revoke: (): void => {
      good.clear();
      renewals.clear();
    },
    close: () => server.stop(true),
  };
}
