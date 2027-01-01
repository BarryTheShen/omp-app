import { MCP_SECRET_MASK, type McpConfigServer } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import { configOf, emptyForm, formFromJson, formOf, isFilledIn, reachWords } from "./mcpForm";

const saved: McpConfigServer = {
  name: "github",
  scope: "user",
  path: "/agent/mcp.json",
  auth: "none",
  config: {
    type: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-github"],
    env: { GITHUB_TOKEN: MCP_SECRET_MASK, EMPTY: "" },
    timeout: 30_000,
  },
};

describe("the MCP server form (#16)", () => {
  test("a form with something typed or pasted in it is not one a click beside it closes; one as it opened is", () => {
    const form = formOf(saved);
    expect(isFilledIn(form, formOf(saved), " ")).toBe(false);
    expect(isFilledIn(form, form, '{"mcpServers": {')).toBe(true);
    const key = { key: "GITHUB_TOKEN", value: "n", savedKey: "GITHUB_TOKEN" };
    expect(isFilledIn(form, { ...form, env: [key] }, "")).toBe(true);
  });

  test("a saved secret left empty under its name goes back as the mask, which keeps it; a typed one replaces it", () => {
    const form = formOf(saved);
    expect(form.env).toEqual([
      { key: "GITHUB_TOKEN", value: "", savedKey: "GITHUB_TOKEN" },
      { key: "EMPTY", value: "", savedKey: null },
    ]);
    expect(configOf(form)).toEqual({
      name: "github",
      config: {
        type: "stdio",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-github"],
        env: { GITHUB_TOKEN: MCP_SECRET_MASK, EMPTY: "" },
        timeout: 30_000,
      },
    });
    const typed = {
      ...form,
      env: [{ key: "GITHUB_TOKEN", value: "new", savedKey: "GITHUB_TOKEN" }],
    };
    expect(configOf(typed)).toMatchObject({ config: { env: { GITHUB_TOKEN: "new" } } });
  });

  test("a saved secret renamed and left empty, a missing command, a bad address and a bad name are refused in words", () => {
    const form = formOf(saved);
    const renamed = { ...form, env: [{ key: "GH_TOKEN", value: "", savedKey: "GITHUB_TOKEN" }] };
    expect(configOf(renamed)).toEqual({
      problem: "Enter the value of GH_TOKEN again. Its saved value is under GITHUB_TOKEN.",
    });
    expect(configOf({ ...form, command: " " })).toEqual({
      problem: "Enter the command that starts the local server.",
    });
    expect(configOf({ ...form, kind: "http", url: "mcp.example.com" })).toEqual({
      problem: "The server's address must start with https:// or http://.",
    });
    expect(configOf({ ...form, name: "two  spaces" })).toEqual({
      problem: "Use letters, digits, '.', ':', '-', '_' and single spaces.",
    });
    expect(
      configOf({ ...form, env: [...form.env, { key: "EMPTY", value: "x", savedKey: null }] }),
    ).toEqual({
      problem: "Two variables have the name EMPTY.",
    });
  });

  test("arguments one a line, blank lines dropped; a remote server keeps its headers; the timeout in seconds", () => {
    const local = {
      ...emptyForm("project"),
      name: "files",
      command: "node",
      args: "server.js\n\n--root\r\n/srv\n",
      timeout: "2.5",
    };
    expect(configOf(local)).toEqual({
      name: "files",
      config: {
        type: "stdio",
        command: "node",
        args: ["server.js", "--root", "/srv"],
        timeout: 2_500,
      },
    });
    const remote = {
      ...emptyForm("user"),
      name: "docs",
      kind: "sse" as const,
      url: "https://docs.example.com/sse",
      headers: [{ key: "Authorization", value: "Bearer t", savedKey: null }],
    };
    expect(configOf(remote)).toEqual({
      name: "docs",
      config: {
        type: "sse",
        url: "https://docs.example.com/sse",
        headers: { Authorization: "Bearer t" },
      },
    });
  });

  test("JSON as MCP pages publish it fills the form: mcpServers, VS Code's servers, a named server, a server alone", () => {
    const claude = formFromJson(
      JSON.stringify({
        mcpServers: {
          github: { command: "npx", args: ["-y", "server"], env: { TOKEN: "t" } },
          other: { url: "https://x.example.com/mcp" },
        },
      }),
      "user",
    );
    expect(claude).toMatchObject({
      form: {
        name: "github",
        kind: "stdio",
        command: "npx",
        args: "-y\nserver",
        env: [{ key: "TOKEN", value: "t", savedKey: null }],
      },
      note: "This JSON has 2 servers. The form shows the first one, github. Add the others separately.",
    });
    const vscode = formFromJson(
      JSON.stringify({
        servers: { docs: { type: "sse", url: "https://d.example.com/sse", headers: { A: "b" } } },
      }),
      "project",
    );
    expect(vscode).toMatchObject({
      form: {
        name: "docs",
        scope: "project",
        kind: "sse",
        url: "https://d.example.com/sse",
        headers: [{ key: "A", value: "b" }],
      },
      note: null,
    });
    expect(
      formFromJson(JSON.stringify({ search: { url: "https://s.example.com/mcp" } }), "user"),
    ).toMatchObject({
      form: { name: "search", kind: "http" },
    });
    expect(
      formFromJson(JSON.stringify({ command: "uvx", args: ["mcp-server-time"] }), "user"),
    ).toMatchObject({
      form: { name: "", command: "uvx", args: "mcp-server-time" },
      note: null,
    });
    expect(formFromJson("{ nope", "user")).toEqual({
      problem: "This is not valid JSON. Check the quotes, commas and brackets.",
    });
    expect(formFromJson(JSON.stringify({ theme: "dark" }), "user")).toEqual({
      problem: "This JSON contains no MCP server. A server has a command or a url.",
    });
  });

  test("the list shows an address's origin alone, and masks the value of an argument that names a secret", () => {
    expect(
      reachWords({
        type: "http",
        url: "https://mcp.example.com/api/s/k3y-in-path/mcp?api_key=s3cret",
      }),
    ).toBe("https://mcp.example.com");
    expect(
      reachWords({
        type: "stdio",
        command: "npx",
        args: ["-y", "server", "--token", "t0ken", "--api-key=k3y", "--root", "/srv"],
      }),
    ).toBe(`npx -y server --token ${MCP_SECRET_MASK} --api-key=${MCP_SECRET_MASK} --root /srv`);
  });
});
