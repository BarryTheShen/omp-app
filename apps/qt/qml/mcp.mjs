// omp's MCP servers in Settings → Tools, as the web app's `mcpForm.ts` and `mcpWords.ts` (held to their cases by
// `tools/mcp.test.ts`): how a server is reached, in words; the editor's form, from a saved server or JSON as MCP pages
// publish it; and the server omp writes from the form, or what to fix first. ES2016, as QML runs it.

/** What a saved value stands as: the page never gets one, and writing it back keeps the saved value. */
export const SECRET_MASK = "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022";

/** A server's name as omp's config code takes it (`McpConfigServerName`). */
const SERVER_NAME = /^[A-Za-z0-9_.:-]+(?: [A-Za-z0-9_.:-]+)*$/;
export function serverNameAllowed(name) {
    return name.length >= 1 && name.length <= 100 && SERVER_NAME.test(name);
}

/** `/mcp` commands take no spaces in a name; omp's files do. */
export function commandable(name) {
    return name.indexOf(" ") < 0;
}

/** How a server's state in the open chat reads (omp's `/mcp list`: "configured" for one that is on, said by its switch). */
export const STATUS_WORDS = { configured: null, connecting: "connecting", ready: "connected", error: "failed", disabled: "off" };
/** Its dot, by the theme's colours. */
export const STATUS_DOTS = { configured: "t4", connecting: "warn", ready: "ok", error: "bad", disabled: "t4" };

/** How omp reaches a server, in a word. */
export const KIND_WORDS = { stdio: "Command", http: "HTTP", sse: "SSE" };

/** What a sign-in ended with, by the server's connection after it. */
export function signedInWords(name, status) {
    if (status === "connected") return "Signed in to " + name + " again; it is connected.";
    if (status === "connecting") return "Signed in to " + name + " again; it is connecting.";
    return "Signed in to " + name + " again.";
}

/** An address's origin (`scheme://host[:port]`, the default port left out), or "" when it is none. */
function originOf(address) {
    const match = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/(?:[^@/?#]*@)?([^/?#]+)/.exec(address.trim());
    if (match === null) return "";
    const scheme = match[1].toLowerCase();
    let host = match[2].toLowerCase();
    if ((scheme === "http" && /:80$/.test(host)) || (scheme === "https" && /:443$/.test(host)))
        host = host.slice(0, host.lastIndexOf(":"));
    return scheme + "://" + host;
}

/** An argument that names a secret (`--token`, `--api-key=…`): its value is masked in the list. */
const SECRET_ARG = /(?:^|[-_])(token|secret|password|api[-_]?key|authorization)(?:$|[-_=])/i;

/**
 * How a server runs, as the list shows it: its command and arguments, with the value of an argument that names a secret
 * masked; or its address's origin alone, as the path and query of an MCP address can carry its key.
 */
export function reachWords(config) {
    if (config.type !== "stdio") return originOf(config.url || "");
    const args = config.args || [];
    const shown = [];
    for (let index = 0; index < args.length; index += 1) {
        const arg = args[index] || "";
        if (!SECRET_ARG.test(arg)) {
            shown.push(arg);
            continue;
        }
        const equals = arg.indexOf("=");
        if (equals >= 0) {
            shown.push(arg.slice(0, equals + 1) + SECRET_MASK);
            continue;
        }
        shown.push(arg);
        if (index + 1 < args.length) {
            shown.push(SECRET_MASK);
            index += 1;
        }
    }
    return [config.command || ""].concat(shown).join(" ");
}

/** The editor's fields, all as typed: `args` one a line; `env` and `headers` rows of `{key, value, savedKey}`. */
export function emptyForm(scope) {
    return { name: "", scope: scope, kind: "stdio", command: "", args: "", env: [], cwd: "", url: "", headers: [], timeout: "", enabled: undefined };
}

/** A copy of a form with some fields changed. */
export function changed(form, change) {
    return Object.assign({}, form, change);
}

function pairsOf(values) {
    return Object.keys(values || {}).map((key) => values[key] === SECRET_MASK
        ? { key: key, value: "", savedKey: key }
        : { key: key, value: values[key], savedKey: null });
}

/** A saved server's form: each saved secret an empty field standing for it. */
export function formOf(server) {
    const config = server.config;
    return {
        name: server.name,
        scope: server.scope,
        kind: config.type,
        command: config.command || "",
        args: (config.args || []).join("\n"),
        env: pairsOf(config.env),
        cwd: config.cwd || "",
        url: config.url || "",
        headers: pairsOf(config.headers),
        timeout: config.timeout === undefined ? "" : String(config.timeout / 1000),
        enabled: config.enabled,
    };
}

/** The pairs as omp keeps them, or what to fix; a saved value left empty under its own name goes back as the mask. */
function valuesOf(pairs, what) {
    const values = {};
    const seen = [];
    for (const pair of pairs) {
        const key = pair.key.trim();
        if (key === "" && pair.value === "") continue;
        if (key === "") return "A " + what + " needs its name.";
        const same = what === "header" ? key.toLowerCase() : key;
        if (seen.includes(same)) return "Two " + what + "s are named " + key + ".";
        seen.push(same);
        if (pair.savedKey !== null && pair.value === "") {
            if (key !== pair.savedKey) return "Type the value of " + key + " again: its saved value is under " + pair.savedKey + ".";
            values[key] = SECRET_MASK;
        } else {
            values[key] = pair.value;
        }
    }
    return values;
}

/** The server omp writes from the form, `{name, config}`, or `{problem}`: what to fix first, in words. */
export function configOf(form) {
    const name = form.name.trim();
    if (!serverNameAllowed(name))
        return { problem: name === "" ? "The server needs a name." : "Name it with letters, digits, '.', ':', '-', '_' and single spaces." };
    let timeout;
    if (form.timeout.trim() !== "") {
        const seconds = Number(form.timeout.trim());
        if (!isFinite(seconds) || seconds <= 0) return { problem: "The timeout is a number of seconds." };
        timeout = Math.round(seconds * 1000);
    }
    const config = {};
    if (form.kind === "stdio") {
        const command = form.command.trim();
        if (command === "") return { problem: "A local server needs the command that starts it." };
        const env = valuesOf(form.env, "variable");
        if (typeof env === "string") return { problem: env };
        const args = form.args.split("\n").map((line) => line.replace(/\r$/, "")).filter((line) => line.trim() !== "");
        const cwd = form.cwd.trim();
        config.type = "stdio";
        config.command = command;
        if (args.length > 0) config.args = args;
        if (Object.keys(env).length > 0) config.env = env;
        if (cwd !== "") config.cwd = cwd;
    } else {
        const url = form.url.trim();
        if (!/^https?:\/\/[^\s/?#]+/i.test(url)) return { problem: "The server's address starts with https:// or http://." };
        const headers = valuesOf(form.headers, "header");
        if (typeof headers === "string") return { problem: headers };
        config.type = form.kind;
        config.url = url;
        if (Object.keys(headers).length > 0) config.headers = headers;
    }
    if (form.enabled !== undefined) config.enabled = form.enabled;
    if (timeout !== undefined) config.timeout = timeout;
    return { name: name, config: config };
}

function isObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function looksLikeServer(value) {
    return isObject(value) && (typeof value.command === "string" || typeof value.url === "string");
}
function textPairs(value) {
    return isObject(value)
        ? Object.keys(value).map((key) => ({ key: key, value: typeof value[key] === "string" ? value[key] : JSON.stringify(value[key]), savedKey: null }))
        : [];
}
function entriesOf(object) {
    return Object.keys(object).map((key) => [key, object[key]]);
}

/**
 * A form from JSON as MCP pages publish it, `{form, note}`, or `{problem}`: `{"mcpServers": {...}}` (omp, Claude,
 * Cursor), `{"servers": {...}}` (VS Code), `{"<name>": {...}}`, or one server's own object. With several servers the form
 * takes the first, and says so. The form keeps `scope`; anything else comes from the JSON.
 */
export function formFromJson(text, scope) {
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch (error) {
        return { problem: "This is not JSON: check its quotes, commas and brackets." };
    }
    if (!isObject(parsed)) return { problem: "Paste an object: { … }." };
    let entries;
    if (isObject(parsed.mcpServers)) entries = entriesOf(parsed.mcpServers);
    else if (isObject(parsed.servers)) entries = entriesOf(parsed.servers);
    else if (looksLikeServer(parsed)) entries = [["", parsed]];
    else entries = entriesOf(parsed).filter((entry) => looksLikeServer(entry[1]));
    const servers = entries.filter((entry) => looksLikeServer(entry[1]));
    if (servers.length === 0) return { problem: "No MCP server in this JSON: a server has a command or a url." };
    const key = servers[0][0];
    const server = servers[0][1];
    const remote = typeof server.url === "string";
    const timeout = typeof server.timeout === "number" && server.timeout > 0 ? server.timeout : null;
    const form = changed(emptyForm(scope), {
        name: serverNameAllowed(key) ? key : "",
        kind: !remote ? "stdio" : server.type === "sse" ? "sse" : "http",
        command: typeof server.command === "string" ? server.command : "",
        args: Array.isArray(server.args) ? server.args.map((arg) => String(arg)).join("\n") : "",
        env: textPairs(server.env),
        cwd: typeof server.cwd === "string" ? server.cwd : "",
        url: typeof server.url === "string" ? server.url : "",
        headers: textPairs(server.headers),
        timeout: timeout === null ? "" : String(timeout / 1000),
        enabled: typeof server.enabled === "boolean" ? server.enabled : undefined,
    });
    const note = servers.length > 1
        ? "This JSON has " + servers.length + " servers: the form has the first, " + key + ". Add the others one at a time."
        : key === "" || form.name !== "" ? null : key + " is not a name omp takes: name the server here.";
    return { form: form, note: note };
}

/**
 * What saving a write says, by whether the open chat read its servers again (`/mcp reload`): `what` is "X added." and
 * the like; `reloaded` is the reload's message, or null when no chat is open or it failed.
 */
export function changedWords(what, reloaded) {
    return reloaded === "MCP servers reloaded."
        ? what + " This chat has read its MCP servers again."
        : what + " Chats started from now on use it.";
}

/**
 * The servers to list: those of the MCP files (`saved`, each with its state in the open chat, `live`) and then those omp
 * found elsewhere (another app's settings), with the words and dot for each.
 */
export function serverRows(saved, live, chatOpen) {
    const rows = [];
    for (const server of saved) {
        const state = live.find((each) => each.name === server.name && each.scope === server.scope)
            || live.find((each) => each.name === server.name);
        const on = server.config.enabled !== false;
        const status = !on ? "disabled" : state !== undefined ? state.status : null;
        const statusWords = status === null ? (chatOpen ? "not in this chat yet" : null) : STATUS_WORDS[status];
        rows.push({
            key: server.scope + "\u0000" + server.name,
            server: server,
            elsewhere: false,
            on: on,
            dot: status === null ? "t4" : STATUS_DOTS[status],
            line: KIND_WORDS[server.config.type] + " · " + (server.scope === "user" ? "every folder" : "this folder") +
                (statusWords === null ? "" : " · " + statusWords),
            reach: reachWords(server.config),
            canTest: chatOpen && on && commandable(server.name),
            canSignIn: chatOpen && on && server.config.type !== "stdio" && commandable(server.name),
        });
    }
    for (const server of live) {
        if (saved.some((each) => each.name === server.name)) continue;
        rows.push({
            key: "elsewhere\u0000" + server.name,
            server: server,
            elsewhere: true,
            on: server.enabled,
            dot: STATUS_DOTS[server.status],
            line: KIND_WORDS[server.transport] + (STATUS_WORDS[server.status] === null ? "" : " · " + STATUS_WORDS[server.status]),
            reach: "Found by omp in another app's settings: it can be turned on or off here.",
            canTest: false,
            canSignIn: false,
        });
    }
    return rows;
}
