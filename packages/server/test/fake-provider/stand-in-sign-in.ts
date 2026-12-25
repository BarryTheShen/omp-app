/**
 * A provider to sign in to, for the web's tests and the simulator's checks: `stand-in`, whose page and callback are on
 * omp's own computer, as Claude's sign-in ends on omp's port there. Its page has one field and Approve; the code
 * `good-code` signs in for good, `soon-code` for two days, as the provider then says. Its model is answered by the fake
 * provider, and only a sign-in gives it a key.
 */

/** The extension that adds it, as omp reads one from a file. */
export const STAND_IN_EXTENSION = `
export default function (pi) {
  pi.registerProvider("stand-in", {
    oauth: {
      name: "Stand-in",
      async login(callbacks) {
        const approved = Promise.withResolvers();
        const server = Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          fetch(request) {
            const { pathname, searchParams } = new URL(request.url);
            if (pathname === "/callback") {
              approved.resolve(searchParams.get("code"));
              return new Response("You are signed in.");
            }
            const back = new URL(searchParams.get("redirect_uri"));
            return new Response(
              "<!doctype html><title>Approve</title><style>html,body{margin:0;height:100%}</style>" +
                "<form action='" + back.origin + back.pathname + "' style='height:100%'>" +
                "<input name='code' style='width:100%;height:50%;font-size:32px' autofocus>" +
                "<button style='width:100%;height:50%;font-size:32px'>Approve</button></form>",
              { headers: { "content-type": "text/html" } },
            );
          },
        });
        const at = "http://localhost:" + server.port;
        callbacks.onAuth({
          url: "http://127.0.0.1:" + server.port + "/authorize?redirect_uri=" + encodeURIComponent(at + "/callback"),
        });
        const answered = new AbortController();
        const code = await Promise.race([
          approved.promise,
          callbacks.onManualCodeInput(answered.signal).then((address) => new URL(address).searchParams.get("code")),
        ]);
        answered.abort();
        setTimeout(() => server.stop(true), 1000);
        if (code === "soon-code")
          return {
            access: "stand-in-key",
            refresh: "stand-in-refresh",
            expires: Date.now() + 8 * 3600_000,
            refreshExpires: Date.now() + 48 * 3600_000,
          };
        if (code !== "good-code") throw new Error("No good code");
        return "stand-in-key";
      },
      refreshToken: async (credentials) => credentials,
      getApiKey: (credentials) => credentials.access,
    },
  });
}
`;

/** The agent folder's `models.yml` with the provider's model in it, answered by the fake provider the file names. */
export function withStandIn(models: string): string {
  const url = /baseUrl: (\S+)/.exec(models)?.[1];
  return models.replace(
    "providers:\n",
    `providers:
  stand-in:
    baseUrl: ${url}
    auth: oauth
    api: openai-completions
    models:
      - id: fake-model
        name: Stand-in Model
`,
  );
}

/** A chat of its model that stopped as it was signed out: omp's entries after the session's own. */
export const SIGNED_OUT_TURN = {
  model: "stand-in/fake-model",
  error: "No API key for provider: stand-in",
} as const;
