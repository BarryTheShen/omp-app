// The Qt app's MCP servers (`qml/mcp.mjs`) held to the web app's: its form cases (`apps/ui/src/settings/mcpForm.test.ts`,
// the same inputs and answers), its words (`mcpWords.ts`), and the contract's mask and name rule.
import { describe, expect, test } from "bun:test";
import {
	MCP_SECRET_MASK,
	McpConfigServerName,
} from "../../../packages/contracts/src/ports/A1/mcp-config";
import * as web from "../../ui/src/settings/mcpWords";
import * as qt from "../qml/mcp.mjs";

const saved = {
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

describe("the MCP server form, as the web's", () => {
	test("the mask, the name rule and the words are the contract's and the web's", () => {
		expect(qt.SECRET_MASK).toBe(MCP_SECRET_MASK);
		for (const name of ["github", "MaaS Slack", "a.b:c-d_e", "two  spaces", " lead", "", "x".repeat(101), "bad/name"])
			expect(qt.serverNameAllowed(name)).toBe(McpConfigServerName.safeParse(name).success);
		expect(qt.STATUS_WORDS).toEqual(web.MCP_STATUS_WORDS);
		expect(qt.KIND_WORDS).toEqual(web.MCP_KIND_WORDS);
		for (const status of ["connected", "connecting", "disconnected"] as const)
			expect(qt.signedInWords("docs", status)).toBe(web.signedInWords("docs", status));
		expect([qt.commandable("a b"), qt.commandable("ab")]).toEqual([web.commandable("a b"), web.commandable("ab")]);
	});

	test("a saved secret left empty under its name goes back as the mask, which keeps it; a typed one replaces it", () => {
		const form = qt.formOf(saved);
		expect(form.env).toEqual([
			{ key: "GITHUB_TOKEN", value: "", savedKey: "GITHUB_TOKEN" },
			{ key: "EMPTY", value: "", savedKey: null },
		]);
		expect(qt.configOf(form)).toEqual({
			name: "github",
			config: {
				type: "stdio",
				command: "npx",
				args: ["-y", "@modelcontextprotocol/server-github"],
				env: { GITHUB_TOKEN: MCP_SECRET_MASK, EMPTY: "" },
				timeout: 30_000,
			},
		});
		const typed = { ...form, env: [{ key: "GITHUB_TOKEN", value: "new", savedKey: "GITHUB_TOKEN" }] };
		expect(qt.configOf(typed)).toMatchObject({ config: { env: { GITHUB_TOKEN: "new" } } });
	});

	test("a saved secret renamed and left empty, a missing command, a bad address and a bad name are refused in words", () => {
		const form = qt.formOf(saved);
		expect(qt.configOf({ ...form, env: [{ key: "GH_TOKEN", value: "", savedKey: "GITHUB_TOKEN" }] })).toEqual({
			problem: "Type the value of GH_TOKEN again: its saved value is under GITHUB_TOKEN.",
		});
		expect(qt.configOf({ ...form, command: " " })).toEqual({ problem: "A local server needs the command that starts it." });
		expect(qt.configOf({ ...form, kind: "http", url: "mcp.example.com" })).toEqual({
			problem: "The server's address starts with https:// or http://.",
		});
		expect(qt.configOf({ ...form, name: "two  spaces" })).toEqual({
			problem: "Name it with letters, digits, '.', ':', '-', '_' and single spaces.",
		});
		expect(qt.configOf({ ...form, env: [...form.env, { key: "EMPTY", value: "x", savedKey: null }] })).toEqual({
			problem: "Two variables are named EMPTY.",
		});
		expect(qt.configOf({ ...form, timeout: "soon" })).toEqual({ problem: "The timeout is a number of seconds." });
		expect(qt.configOf({ ...form, name: "" })).toEqual({ problem: "The server needs a name." });
	});

	test("arguments one a line, blank lines dropped; a remote server keeps its headers; the timeout in seconds", () => {
		const local = { ...qt.emptyForm("project"), name: "files", command: "node", args: "server.js\n\n--root\r\n/srv\n", timeout: "2.5" };
		expect(qt.configOf(local)).toEqual({
			name: "files",
			config: { type: "stdio", command: "node", args: ["server.js", "--root", "/srv"], timeout: 2_500 },
		});
		const remote = {
			...qt.emptyForm("user"),
			name: "docs",
			kind: "sse",
			url: "https://docs.example.com/sse",
			headers: [{ key: "Authorization", value: "Bearer t", savedKey: null }],
		};
		expect(qt.configOf(remote)).toEqual({
			name: "docs",
			config: { type: "sse", url: "https://docs.example.com/sse", headers: { Authorization: "Bearer t" } },
		});
		// Header names are one in any case.
		expect(
			qt.configOf({ ...remote, headers: [...remote.headers, { key: "authorization", value: "x", savedKey: null }] }),
		).toEqual({ problem: "Two headers are named authorization." });
	});

	test("JSON as MCP pages publish it fills the form: mcpServers, VS Code's servers, a named server, a server alone", () => {
		const claude = qt.formFromJson(
			JSON.stringify({
				mcpServers: {
					github: { command: "npx", args: ["-y", "server"], env: { TOKEN: "t" } },
					other: { url: "https://x.example.com/mcp" },
				},
			}),
			"user",
		);
		expect(claude).toMatchObject({
			form: { name: "github", kind: "stdio", command: "npx", args: "-y\nserver", env: [{ key: "TOKEN", value: "t", savedKey: null }] },
			note: "This JSON has 2 servers: the form has the first, github. Add the others one at a time.",
		});
		const vscode = qt.formFromJson(
			JSON.stringify({ servers: { docs: { type: "sse", url: "https://d.example.com/sse", headers: { A: "b" } } } }),
			"project",
		);
		expect(vscode).toMatchObject({
			form: { name: "docs", scope: "project", kind: "sse", url: "https://d.example.com/sse", headers: [{ key: "A", value: "b" }] },
			note: null,
		});
		expect(qt.formFromJson(JSON.stringify({ search: { url: "https://s.example.com/mcp" } }), "user")).toMatchObject({
			form: { name: "search", kind: "http" },
		});
		expect(qt.formFromJson(JSON.stringify({ command: "uvx", args: ["mcp-server-time"] }), "user")).toMatchObject({
			form: { name: "", command: "uvx", args: "mcp-server-time" },
			note: null,
		});
		expect(qt.formFromJson(JSON.stringify({ "bad/name": { command: "x" } }), "user")).toMatchObject({
			form: { name: "" },
			note: "bad/name is not a name that works: name the server here.",
		});
		expect(qt.formFromJson("{ nope", "user")).toEqual({ problem: "This is not JSON: check its quotes, commas and brackets." });
		expect(qt.formFromJson(JSON.stringify({ theme: "dark" }), "user")).toEqual({
			problem: "No MCP server in this JSON: a server has a command or a url.",
		});
	});

	test("the list shows an address's origin alone, and masks the value of an argument that names a secret", () => {
		expect(qt.reachWords({ type: "http", url: "https://mcp.example.com/api/s/k3y-in-path/mcp?api_key=s3cret" })).toBe(
			"https://mcp.example.com",
		);
		expect(qt.reachWords({ type: "sse", url: "HTTPS://user:pw@Mcp.Example.com:443/sse" })).toBe("https://mcp.example.com");
		expect(qt.reachWords({ type: "http", url: "http://127.0.0.1:8080/mcp" })).toBe("http://127.0.0.1:8080");
		expect(qt.reachWords({ type: "http", url: "not an address" })).toBe("");
		expect(
			qt.reachWords({
				type: "stdio",
				command: "npx",
				args: ["-y", "server", "--token", "t0ken", "--api-key=k3y", "--root", "/srv"],
			}),
		).toBe(`npx -y server --token ${MCP_SECRET_MASK} --api-key=${MCP_SECRET_MASK} --root /srv`);
	});

	test("the list: each file's server with its state in the open chat, then those omp found elsewhere", () => {
		const docs = { name: "docs", scope: "project", path: "/f/.omp/mcp.json", auth: "none", config: { type: "http", url: "https://d.example.com/mcp" } };
		const off = { ...saved, config: { ...saved.config, enabled: false } };
		const live = [
			{ name: "docs", scope: "project", transport: "http", enabled: true, status: "ready" },
			{ name: "claude thing", scope: "user", transport: "stdio", enabled: false, status: "disabled" },
		];
		const rows = qt.serverRows([off, docs], live, true);
		expect(rows.map((row: { line: string }) => row.line)).toEqual([
			"Command · every folder · off",
			"HTTP · this folder · connected",
			"Command · off",
		]);
		expect(rows.map((row: { dot: string }) => row.dot)).toEqual(["t4", "ok", "t4"]);
		expect(rows[1]).toMatchObject({ canTest: true, canSignIn: true, elsewhere: false, reach: "https://d.example.com" });
		expect(rows[0]).toMatchObject({ canTest: false, canSignIn: false, on: false });
		expect(rows[2]).toMatchObject({ elsewhere: true, on: false });
		// No chat open: no state, and no Test or Sign in again.
		const closed = qt.serverRows([docs], [], false);
		expect(closed[0]).toMatchObject({ line: "HTTP · this folder", canTest: false, canSignIn: false });
		expect(qt.serverRows([docs], [], true)[0].line).toBe("HTTP · this folder · not in this chat yet");
		expect(qt.changedWords("docs added.", "MCP servers reloaded.")).toBe("docs added. This chat has read its MCP servers again.");
		expect(qt.changedWords("docs added.", null)).toBe("docs added. Chats started from now on use it.");
	});
});
