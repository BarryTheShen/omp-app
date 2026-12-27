// A tool call's card as the web transcript draws it (apps/ui/src/vendor/collab-web/tool-render/: ToolView.tsx,
// registry.ts, util.ts, parts.tsx, generic.tsx, tools/*.tsx), ported to plain values QML draws (ToolView.qml): a one-line
// summary as runs of text, and a body as blocks. Held to the web's own components by tools/tools.test.ts, which renders
// them to markup and compares the visible text with `textOf`.
//
// A call here is the row's (`omp_core::view`): `{name, args, intent, state, result: {content, details, isError}}`, its
// pictures as files (`src`) rather than base64.
//
// Runs: `{t, s}` with `s` one of plain, err, muted, faint, path, lines, pattern, badge (with `tone`), agent.
// Blocks: `{b: "cmd" | "line" | "badges" | "kv" | "out" | "images" | "note" | "row" | "diff" | "todo" | "faint"}`.

// —— util.ts ——

export function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function str(value) {
    return typeof value === "string" ? value : null
}

export function num(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : null
}

export function display(value) {
    if (value === null || value === undefined) return ""
    if (typeof value === "string") return value
    if (typeof value === "number" || typeof value === "boolean") return String(value)
    try {
        return JSON.stringify(value) ?? ""
    } catch (error) {
        return String(value)
    }
}

export function shortenPath(p) {
    for (const prefix of ["/Users/", "/home/"]) {
        if (p.startsWith(prefix)) {
            const rest = p.slice(prefix.length)
            const slash = rest.indexOf("/")
            return slash < 0 ? "~" : `~${rest.slice(slash)}`
        }
    }
    return p
}

export function scopePaths(args) {
    const raw = args.path ?? args.paths
    if (typeof raw === "string") {
        const trimmed = raw.trim()
        if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
            try {
                const parsed = JSON.parse(trimmed)
                if (Array.isArray(parsed) && parsed.every((p) => typeof p === "string")) return parsed
            } catch (error) {
                // Not JSON: the whole string is one path.
            }
        }
        return [raw]
    }
    if (Array.isArray(raw)) return raw.filter((p) => typeof p === "string")
    return []
}

export function truncate(s, maxLen) {
    const max = maxLen === undefined ? 100 : maxLen
    return s.length <= max ? s : `${s.slice(0, max)}…`
}

export function normalizeWs(s) {
    return s.replace(/\s+/g, " ").trim()
}

export function replaceTabs(s) {
    return s.replace(/\t/g, "   ")
}

const ANSI = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g

export function stripAnsi(s) {
    return s.replace(ANSI, "")
}

const EXT_TO_LANG = {
    ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript", js: "javascript", jsx: "javascript",
    mjs: "javascript", cjs: "javascript", py: "python", rb: "ruby", rs: "rust", go: "go", java: "java", kt: "kotlin",
    swift: "swift", c: "c", h: "c", cpp: "cpp", cc: "cpp", hpp: "cpp", cs: "csharp", php: "php", sh: "bash", bash: "bash",
    zsh: "bash", fish: "bash", sql: "sql", html: "html", css: "css", scss: "scss", less: "less", json: "json",
    jsonc: "json", json5: "json", yaml: "yaml", yml: "yaml", toml: "ini", ini: "ini", xml: "xml", svg: "xml",
    md: "markdown", mdx: "markdown", dockerfile: "dockerfile", lua: "lua", zig: "zig", diff: "diff", patch: "diff",
}

export function languageFromPath(filePath) {
    const base = filePath.split("/").pop() ?? ""
    if (/^dockerfile$/i.test(base)) return "dockerfile"
    const ext = (base.split(".").pop() ?? "").toLowerCase()
    return Object.prototype.hasOwnProperty.call(EXT_TO_LANG, ext) ? EXT_TO_LANG[ext] : null
}

export function resultTextOf(result) {
    if (!result) return ""
    const parts = []
    for (const block of result.content ?? []) {
        if (block.type === "text" && typeof block.text === "string") parts.push(block.text)
    }
    return parts.join("\n")
}

/** A result's pictures, as the files the list shows them from. */
export function resultImagesOf(result) {
    if (!result) return []
    return (result.content ?? []).filter((block) => block.type === "image" && typeof block.src === "string")
}

export function detailsRecord(result) {
    return result && isRecord(result.details) ? result.details : null
}

export function argsDigest(args, maxLen) {
    if (args === null || args === undefined) return ""
    if (isRecord(args) && Object.keys(args).length === 0) return ""
    return truncate(normalizeWs(display(args)), maxLen === undefined ? 96 : maxLen)
}

// —— parts.tsx, as values ——

const run = (t, s) => ({ t: t, s: s ?? "plain" })
const badge = (t, tone) => ({ t: t, s: "badge", tone: tone ?? "" })
/** Falsy items left out, as `Badges` skips them. */
const present = (items) => items.filter((item) => item !== null && item !== undefined && item !== "" && item !== false)

/** `PathText`: a path with its `:from-to` range or selector. */
function pathRuns(path, from, to, sel) {
    const runs = [run(shortenPath(path), "path")]
    if (from != null || to != null) {
        const start = from ?? 1
        runs.push(run(to != null ? `:${start}-${to}` : `:${start}`, "lines"))
    }
    if (sel) runs.push(run(`:${sel}`, "lines"))
    return runs
}

/** `InvalidArg`. */
const invalid = (what) => run(`[invalid ${what ?? "arg"}]`, "err")

/** `Badges`: one block of chips, none when every item is falsy. Items: text or `{t, tone}`. */
function badgesBlock(items) {
    const shown = present(items)
    if (shown.length === 0) return null
    return { b: "badges", items: shown.map((item) => (typeof item === "string" ? badge(item) : item)) }
}

/** `Output`: text with tabs widened and escapes taken out, folded past `maxLines` (QML unfolds it). */
function outBlock(text, options) {
    const o = options ?? {}
    const maxLines = o.maxLines ?? 10
    const clean = replaceTabs(stripAnsi(text)).replace(/\n+$/, "")
    const lines = clean.split("\n")
    const collapsible = lines.length > maxLines + 1
    return {
        b: "out",
        text: clean,
        shown: collapsible ? lines.slice(0, maxLines).join("\n") : clean,
        more: collapsible ? lines.length - maxLines : 0,
        lang: o.error ? null : (o.lang ?? null),
        error: o.error === true,
        code: (o.variant ?? "plain") === "code",
        title: o.title ?? "",
        bare: o.bare === true,
    }
}

/** `CodeBlock`. */
function codeBlock(code, lang, title, maxLines) {
    if (!code) return null
    return outBlock(code, { lang: lang, maxLines: maxLines ?? 14, variant: "code", title: title })
}

/** `ResultText`. */
function resultText(result, options) {
    const o = options ?? {}
    const text = resultTextOf(result).trim()
    if (!text) return null
    return outBlock(text, {
        maxLines: o.maxLines ?? 10,
        lang: result && result.isError ? null : o.lang,
        error: result ? result.isError === true : false,
        variant: o.variant ?? (o.lang ? "code" : "plain"),
        title: o.title,
    })
}

/** `ResultImages`. */
function resultImages(result) {
    const images = resultImagesOf(result)
    return images.length === 0 ? null : { b: "images", srcs: images.map((image) => image.src) }
}

/** `Note`: runs or a text. */
function note(tone, runs) {
    return { b: "note", tone: tone ?? "", runs: typeof runs === "string" ? [run(runs)] : runs }
}

/** `Row`: a key (runs, or none) and its value's runs. */
function row(key, runs) {
    return { b: "row", key: key ?? null, runs: runs }
}

/** `DiffBlock`: rows added, removed, hunk headers, gaps; `rows` folded past `maxLines`, `all` for unfolded. */
function diffBlock(diff, maxLines) {
    const max = maxLines ?? 80
    const all = replaceTabs(stripAnsi(diff)).replace(/\n+$/, "").split("\n").map((line) => {
        if (line.trim().length === 0) return { kind: "gap", text: "…" }
        if (line.startsWith("+")) return { kind: "add", text: line }
        if (line.startsWith("-")) return { kind: "del", text: line }
        if (line.startsWith("@@")) return { kind: "hunk", text: line }
        return { kind: "", text: line }
    })
    const collapsible = all.length > max + 1
    return { b: "diff", rows: collapsible ? all.slice(0, max) : all, all: all, more: collapsible ? all.length - max : 0 }
}

/** `AgentLink`: an accent chip, which opens the agent where the chat has it (`agent`). */
const agentChip = (id) => Object.assign(badge(taskIdLabel(id), "accent"), { agent: id })

// —— generic.tsx ——

const generic = {
    summary: (p) => [run(argsDigest(p.args))],
    body: (p) => {
        let argText = ""
        try {
            argText = JSON.stringify(p.args, null, 2) ?? ""
        } catch (error) {
            argText = String(p.args)
        }
        return [
            argText && argText !== "{}" ? outBlock(argText, { lang: "json", variant: "code", maxLines: 12, title: "args" }) : null,
            resultImages(p.result),
            resultText(p.result, { maxLines: 10 }),
        ]
    },
}

// —— tools/bash.tsx ——

const SHELL_SAFE = /^[\w@%+=:,./-]+$/
const RAW_OUTPUT_NOTICE = /\[raw output: (artifact:\/\/[\w-]+|local:\/\/\d+\.log)\]/

function envPrefix(env) {
    const parts = []
    for (const k in env) {
        const v = display(env[k])
        parts.push(`${k}=${SHELL_SAFE.test(v) ? v : JSON.stringify(v)}`)
    }
    return parts.join(" ")
}

function asyncDetailsOf(details) {
    if (!details || !isRecord(details.async)) return null
    const state = str(details.async.state)
    return state ? { state: state, jobId: str(details.async.jobId) } : null
}

const bash = {
    summary: (p) => {
        const command = p.args.command === undefined ? "…" : str(p.args.command)
        if (command === null) return [invalid("command")]
        const text = truncate(normalizeWs(command) || "…", 80)
        return [run(text, p.result && p.result.isError ? "err" : "plain")]
    },
    body: (p) => {
        const args = p.args
        const result = p.result
        const command = args.command === undefined ? "…" : str(args.command)
        const prefix = isRecord(args.env) ? envPrefix(args.env) : ""
        const cwd = str(args.cwd)
        const head = num(args.head)
        const tail = num(args.tail)
        const details = detailsRecord(result)
        const exitCode = num(details?.exitCode)
        const wallTimeMs = num(details?.wallTimeMs)
        const timeoutSeconds = num(args.timeout) ?? num(details?.timeoutSeconds)
        const requestedTimeoutSeconds = num(details?.requestedTimeoutSeconds)
        const job = asyncDetailsOf(details)
        const raw = RAW_OUTPUT_NOTICE.exec(resultTextOf(result))
        const rawOutput = raw === null ? null : raw[1]
        const stats = []
        if (wallTimeMs !== null)
            stats.push(wallTimeMs < 1000 ? `wall ${Math.round(wallTimeMs)}ms` : `wall ${(wallTimeMs / 1000).toFixed(1)}s`)
        if (requestedTimeoutSeconds !== null && requestedTimeoutSeconds !== timeoutSeconds)
            stats.push(`requested timeout ${requestedTimeoutSeconds}s clamped`)
        if (job?.jobId) stats.push(`job ${job.jobId}`)
        if (rawOutput) stats.push(`raw output ${rawOutput}`)
        return [
            { b: "cmd", env: prefix ? `${prefix} ` : "", runs: command === null ? [invalid("command")] : [run(command)] },
            badgesBlock([
                cwd && badge(`cwd=${shortenPath(cwd)}`),
                timeoutSeconds !== null && badge(`timeout=${timeoutSeconds}s`),
                args.pty === true && badge("pty", "accent"),
                !job && args.async === true && badge("async", "accent"),
                head !== null && badge(`head=${head}`),
                tail !== null && badge(`tail=${tail}`),
                exitCode !== null && badge(`exit ${exitCode}`, "err"),
                job && badge(`async ${job.state}`, job.state === "failed" ? "err" : job.state === "running" ? "accent" : "ok"),
            ]),
            resultImages(result),
            resultText(result, { maxLines: 12 }),
            stats.length > 0 ? row(null, [run(stats.join(" · "))]) : null,
        ]
    },
}

// —— tools/read.tsx ——

const SEL_CHUNK = /^(raw|conflicts|\d+(?:[-+]\d*)?(?:,\d+(?:[-+]\d*)?)*)$/i

function splitPathSel(rawPath) {
    let path = rawPath
    const chunks = []
    for (let i = 0; i < 2; i++) {
        const idx = path.lastIndexOf(":")
        if (idx <= 0 || !SEL_CHUNK.test(path.slice(idx + 1))) break
        chunks.unshift(path.slice(idx + 1))
        path = path.slice(0, idx)
    }
    return { path: path, sel: chunks.length > 0 ? chunks.join(":") : null }
}

function readArgs(args) {
    const rawPath = str(args.path) ?? str(args.file_path) ?? ""
    const split = splitPathSel(rawPath)
    const sel = str(args.sel) ?? split.sel
    const offset = num(args.offset)
    const limit = num(args.limit)
    const from = offset !== null || limit !== null ? (offset ?? 1) : null
    const to = from !== null && limit !== null ? from + limit - 1 : null
    return { path: split.path || rawPath, sel: sel, from: from, to: to }
}

const read = {
    summary: (p) => {
        const a = readArgs(p.args)
        return pathRuns(a.path || "…", a.from, a.to, a.sel)
    },
    body: (p) => {
        const a = readArgs(p.args)
        const details = detailsRecord(p.result)
        const suffix = details && isRecord(details.suffixResolution) ? details.suffixResolution : null
        const summary = details && isRecord(details.summary) ? details.summary : null
        const resolvedPath = details ? str(details.resolvedPath) : null
        const suffixTo = suffix ? str(suffix.to) : null
        const suffixFrom = suffix ? str(suffix.from) : null
        const elided = summary ? num(summary.elidedSpans) : null
        const conflicts = details ? num(details.conflictCount) : null
        const truncated = details ? isRecord(details.truncation) : false
        const resolved = suffixTo ?? resolvedPath
        const pairs = []
        if (resolved !== null) pairs.push({ k: "resolved", runs: pathRuns(resolved) })
        if (suffixFrom !== null) pairs.push({ k: "corrected from", runs: [run(shortenPath(suffixFrom))] })
        return [
            pairs.length > 0 ? { b: "kv", pairs: pairs } : null,
            badgesBlock([
                conflicts !== null && conflicts > 0 && badge(`${conflicts} conflict${conflicts === 1 ? "" : "s"}`, "warn"),
                elided !== null && elided > 0 && badge(`${elided} elided span${elided === 1 ? "" : "s"}`),
                truncated && badge("truncated", "warn"),
            ]),
            resultImages(p.result),
            resultText(p.result, { maxLines: 12, lang: languageFromPath(a.path), variant: "code" }),
        ]
    },
}

// —— tools/write.tsx ——

function diagnosticsOf(details) {
    if (!details || !isRecord(details.diagnostics)) return null
    const d = details.diagnostics
    const messages = []
    if (Array.isArray(d.messages)) for (const m of d.messages) if (typeof m === "string") messages.push(m)
    const summary = str(d.summary)
    if (messages.length === 0 && !summary) return null
    return { server: str(d.server) ?? undefined, messages: messages, summary: summary, errored: d.errored === true }
}

const write = {
    summary: (p) => {
        const path = str(p.args.file_path ?? p.args.path)
        const content = str(p.args.content)
        // A window brings a long file as its start and its number of lines.
        const lines = typeof p.args.contentLines === "number" ? p.args.contentLines : content ? content.split("\n").length : 0
        const runs = path === null ? [invalid("path")] : pathRuns(path)
        if (lines > 1) runs.push(badge(`${lines} lines`))
        return runs
    },
    body: (p) => {
        const path = str(p.args.file_path ?? p.args.path)
        const content = str(p.args.content)
        const details = detailsRecord(p.result)
        const diagnostics = diagnosticsOf(details)
        return [
            badgesBlock([
                details?.madeExecutable === true && badge("made executable", "ok"),
                diagnostics?.summary &&
                    badge(`${diagnostics.server ? `${diagnostics.server}: ` : ""}${diagnostics.summary}`, diagnostics.errored ? "err" : "warn"),
            ]),
            content === null
                ? note("err", [invalid("content"), run(" — expected string")])
                : codeBlock(content, path ? languageFromPath(path) : null, undefined, 12),
            resultText(p.result, { maxLines: 4 }),
            diagnostics && diagnostics.messages.length > 0
                ? outBlock(diagnostics.messages.join("\n"), { title: "diagnostics", error: diagnostics.errored, maxLines: 8 })
                : null,
            // omp-app (#2836): an HTML file written, as a page on the paired devices.
            path !== null && /\.html?$/i.test(path) && p.result && p.result.isError !== true ? { b: "page", path: path } : null,
        ]
    },
}

/** A path a chat's tool wrote, relative to the chat's folder; "" for one outside it (`inFolder` in the web's ChatPane). */
export function inFolder(folder, path) {
    const relative = !path.startsWith("/") ? path.replace(/^\.\//, "") : path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : ""
    return relative.split("/").includes("..") ? "" : relative
}

// —— tools/glob.tsx ——

const glob = {
    summary: (p) => {
        const raw = p.args.path ?? p.args.paths
        if (raw !== undefined && typeof raw !== "string" && !Array.isArray(raw)) return [invalid("path")]
        const globs = scopePaths(p.args).map(shortenPath).join(", ")
        return [run(truncate(globs || "*", 120), "pattern")]
    },
    body: (p) => {
        const args = p.args
        const result = p.result
        const details = detailsRecord(result)
        const limit = num(args.limit)
        const timeout = num(args.timeout)
        const fileCount = num(details?.fileCount)
        const resultLimit = num(details?.resultLimitReached)
        const scopePath = str(details?.scopePath)
        const error = str(details?.error)
        const meta = details && isRecord(details.meta) ? details.meta : null
        const limits = meta && isRecord(meta.limits) ? meta.limits : null
        const truncated =
            Boolean(details?.truncated) ||
            resultLimit !== null ||
            (details !== null && isRecord(details.truncation)) ||
            (meta !== null && isRecord(meta.truncation)) ||
            Boolean(limits?.resultLimit)
        const missing = Array.isArray(details?.missingPaths) ? details.missingPaths.filter((x) => typeof x === "string") : []
        return [
            badgesBlock([
                limit !== null && badge(`limit ${limit}`),
                args.gitignore === false && badge("no-gitignore"),
                args.hidden === false && badge("no-hidden"),
                timeout !== null && badge(`timeout ${timeout}s`),
                fileCount !== null && badge(`${fileCount} file${fileCount === 1 ? "" : "s"}`, "accent"),
                scopePath !== null && badge(`in ${shortenPath(scopePath)}`),
                truncated && badge(resultLimit !== null ? `truncated at ${resultLimit}` : "truncated", "warn"),
            ]),
            missing.length > 0 ? note("warn", `skipped missing: ${missing.map(shortenPath).join(", ")}`) : null,
            error !== null && !(result && result.isError) ? note("err", error) : null,
            resultText(result, { maxLines: 12 }),
        ]
    },
}

// —— tools/grep.tsx ——

function grepPaths(args) {
    const list = scopePaths(args).map(shortenPath)
    return list.length ? list : ["."]
}

function grepBadges(args) {
    const badges = []
    const g = str(args.glob)
    if (g) badges.push(`glob=${g}`)
    const type = str(args.type)
    if (type) badges.push(`type=${type}`)
    if (args.i === true) badges.push("i")
    if (args.multiline === true) badges.push("multiline")
    if (args.gitignore === false) badges.push("no-gitignore")
    const skip = num(args.skip)
    if (skip !== null && skip > 0) badges.push(`skip=${skip}`)
    return badges
}

function patternRuns(args) {
    const pattern = str(args.pattern)
    return [pattern === null ? invalid("pattern") : run(`/${pattern}/`, "pattern")]
}

const grep = {
    summary: (p) => patternRuns(p.args).concat([run(" "), run("in", "muted"), run(" "), run(grepPaths(p.args).join(", "), "path"), run(" ")],
        grepBadges(p.args).map((t) => badge(t))),
    body: (p) => {
        const details = detailsRecord(p.result)
        const matchCount = num(details?.matchCount)
        const fileCount = num(details?.fileCount)
        const truncated = details?.truncated === true
        const error = str(details?.error)
        const missing = []
        if (details && Array.isArray(details.missingPaths))
            for (const x of details.missingPaths) if (typeof x === "string") missing.push(shortenPath(x))
        const badges = grepBadges(p.args)
        if (matchCount !== null) badges.push(`${matchCount} ${matchCount === 1 ? "match" : "matches"}`)
        if (fileCount !== null) badges.push(`${fileCount} ${fileCount === 1 ? "file" : "files"}`)
        const head = patternRuns(p.args).concat([run(" "), run("in", "muted"), run(" "), run(grepPaths(p.args).join(", "), "path"), run(" ")],
            badges.map((t) => badge(t)))
        if (truncated) head.push(run(" "), badge("truncated", "warn"))
        return [
            { b: "line", runs: head },
            missing.length > 0 ? note("warn", `skipped missing: ${missing.join(", ")}`) : null,
            error !== null && !resultTextOf(p.result).trim() ? note("err", error) : null,
            resultText(p.result, { maxLines: 14, variant: "code" }),
        ]
    },
}

// —— tools/edit.tsx ——

function headerPath(line) {
    const trimmed = line.replace(/\s+$/, "")
    if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return null
    let body = trimmed.slice(1, -1).trim()
    const hash = /#[0-9a-fA-F]{4}$/.exec(body)
    if (hash) body = body.slice(0, hash.index)
    if (body.length >= 2) {
        const first = body[0]
        if ((first === '"' || first === "'") && first === body[body.length - 1]) body = body.slice(1, -1)
    }
    return body.length > 0 ? body : null
}

const APPLY_PATCH_HEADER = /^\*{3} (?:Update|Add|Delete) File:\s*(.+)$/

function inputPaths(input) {
    const stripped = input.startsWith("\uFEFF") ? input.slice(1) : input
    const paths = []
    for (const rawLine of stripped.split("\n")) {
        const line = rawLine.replace(/\r$/, "")
        const fromHashline = headerPath(line)
        if (fromHashline) {
            paths.push(fromHashline)
            continue
        }
        const fromApplyPatch = APPLY_PATCH_HEADER.exec(line.trim())
        if (fromApplyPatch) paths.push(fromApplyPatch[1].trim())
    }
    return paths
}

const OP_HEADER = /^(?:replace|insert|delete)\b/

function countOps(input) {
    let count = 0
    for (const line of input.split("\n")) if (OP_HEADER.test(line)) count++
    return count
}

function diffStats(diff) {
    let added = 0
    let removed = 0
    for (const line of diff.split("\n")) {
        if (line.startsWith("+")) added++
        else if (line.startsWith("-")) removed++
    }
    return { added: added, removed: removed }
}

function fileEntry(d) {
    const diag = isRecord(d.diagnostics) ? d.diagnostics : null
    const messages = []
    if (diag && Array.isArray(diag.messages)) for (const m of diag.messages) if (typeof m === "string") messages.push(m)
    return {
        path: str(d.path),
        diff: str(d.diff),
        firstChangedLine: num(d.firstChangedLine),
        op: str(d.op),
        move: str(d.move),
        isError: d.isError === true,
        errorText: str(d.displayErrorText) ?? str(d.errorText),
        diagnostics: diag ? { summary: str(diag.summary), messages: messages, errored: diag.errored === true } : null,
    }
}

function fileSection(entry, fallbackPath) {
    const path = entry.path ?? fallbackPath ?? null
    const op = entry.op === "create" || entry.op === "delete" ? entry.op : null
    const diag = entry.diagnostics
    const blocks = []
    if (path !== null || op !== null || entry.move !== null) {
        let runs = []
        if (path !== null) runs = runs.concat(pathRuns(path, entry.isError ? null : entry.firstChangedLine))
        if (entry.move !== null) runs = runs.concat([run(" → ")], pathRuns(entry.move))
        if (op !== null) runs.push(run(" "), badge(op, op === "delete" ? "err" : "ok"))
        if (entry.isError) runs.push(run(" "), badge("failed", "err"))
        blocks.push(row(null, runs))
    }
    if (entry.isError) {
        if (entry.errorText !== null) blocks.push(outBlock(entry.errorText, { error: true, maxLines: 10 }))
    } else if (entry.diff !== null && entry.diff.length > 0) {
        blocks.push(diffBlock(entry.diff, 40))
    }
    if (diag?.summary) blocks.push(note(diag.errored ? "err" : "warn", diag.summary))
    if (diag !== null && diag.messages.length > 0) blocks.push(outBlock(diag.messages.join("\n"), { maxLines: 6 }))
    return blocks
}

const edit = {
    summary: (p) => {
        const args = p.args
        const result = p.result
        const input = str(args.input) ?? str(args._input)
        const paths = input ? inputPaths(input) : []
        const argPath = str(args.file_path) ?? str(args.path)
        if (paths.length === 0 && argPath) paths.push(argPath)
        if (paths.length === 0 && Array.isArray(args.edits)) {
            for (const e of args.edits) {
                const one = isRecord(e) ? str(e.path) : null
                if (one && !paths.includes(one)) paths.push(one)
            }
        }
        const opCount = input ? countOps(input) : 0
        const details = detailsRecord(result)
        // A window brings an edit's lines counted, without the diff.
        const counted = details && isRecord(details.diffStats) ? details.diffStats : null
        const diff = details && !(result && result.isError === true) ? str(details.diff) : null
        const stats = counted !== null && !(result && result.isError === true)
            ? { added: Number(counted.added) || 0, removed: Number(counted.removed) || 0 }
            : diff ? diffStats(diff) : null
        const firstLine = input ? truncate(normalizeWs(input.split("\n", 1)[0] ?? ""), 80) : ""
        let runs = paths.length > 0 ? pathRuns(paths[0]) : [run(firstLine)]
        if (paths.length > 1) runs.push(run(" "), badge(`+${paths.length - 1} more`))
        if (opCount > 0) runs.push(run(" "), badge(`${opCount} op${opCount === 1 ? "" : "s"}`))
        if (stats !== null && stats.added > 0) runs.push(run(" "), badge(`+${stats.added}`, "ok"))
        if (stats !== null && stats.removed > 0) runs.push(run(" "), badge(`−${stats.removed}`, "err"))
        if (result && result.isError === true) runs.push(run(" "), badge("failed", "err"))
        return runs
    },
    body: (p) => {
        const args = p.args
        const result = p.result
        const input = str(args.input) ?? str(args._input)
        const details = detailsRecord(result)
        const perFile = []
        if (details && Array.isArray(details.perFileResults))
            for (const f of details.perFileResults) if (isRecord(f)) perFile.push(fileEntry(f))
        const fallbackPath = str(args.file_path) ?? str(args.path) ?? (input ? (inputPaths(input)[0] ?? null) : null)
        let blocks = []
        if (perFile.length > 0) {
            for (const f of perFile) blocks = blocks.concat(fileSection(f))
        } else if (result && result.isError === true) {
            blocks.push(resultText(result, { maxLines: 15 }))
        } else if (details) {
            const top = fileEntry(details)
            if (top.diff !== null || top.diagnostics !== null || top.move !== null) blocks = blocks.concat(fileSection(top, fallbackPath))
            else blocks.push(resultText(result, { maxLines: 8 }))
        } else {
            blocks.push(resultText(result, { maxLines: 8 }))
        }
        if (Array.isArray(args.edits) && args.edits.length > 0) {
            const pairs = args.edits.map((e) =>
                isRecord(e)
                    ? { k: str(e.op) ?? "edit", runs: [run(str(e.sel) ?? str(e.path) ?? str(e.rename) ?? str(e.move) ?? "?")] }
                    : { k: "edit", runs: [invalid("edit")] })
            blocks.push({ b: "kv", pairs: pairs })
        }
        if (input !== null && input.length > 0) blocks.push(outBlock(input, { variant: "code", maxLines: 10, title: "input" }))
        if (input === null && (args.input !== undefined || args._input !== undefined)) blocks.push({ b: "line", runs: [invalid("input")] })
        return blocks
    },
}

// —— tools/todo.tsx ——

const TASK_ICONS = { completed: "✓", in_progress: "→", abandoned: "✕", pending: "○" }
const ROMAN_PAIRS = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"],
    [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]]

function roman(n) {
    if (n <= 0) return ""
    let out = ""
    let rem = n
    for (const pair of ROMAN_PAIRS) {
        while (rem >= pair[0]) {
            out += pair[1]
            rem -= pair[0]
        }
    }
    return out
}

function toOps(args) {
    if (Array.isArray(args.ops)) return args.ops
    return typeof args.op === "string" ? [args] : []
}

function opRow(entry) {
    if (!isRecord(entry)) return null
    const parts = []
    const task = str(entry.task)
    const phase = str(entry.phase)
    if (task !== null) parts.push(task)
    if (phase !== null) parts.push(phase)
    if (Array.isArray(entry.items) && entry.items.length > 0)
        parts.push(`${entry.items.length} item${entry.items.length === 1 ? "" : "s"}`)
    if (Array.isArray(entry.list) && entry.list.length > 0) {
        let tasks = 0
        for (const phaseEntry of entry.list)
            if (isRecord(phaseEntry) && Array.isArray(phaseEntry.items)) tasks += phaseEntry.items.length
        parts.push(`${entry.list.length} phase${entry.list.length === 1 ? "" : "s"} · ${tasks} tasks`)
    }
    return row([run(str(entry.op) ?? "update")], [run(truncate(normalizeWs(parts.join(" · ")), 160))])
}

function board(phases) {
    const items = []
    for (let i = 0; i < phases.length; i++) {
        const phase = phases[i]
        if (!isRecord(phase)) continue
        items.push({ phase: `${roman(i + 1)}. ${str(phase.name) ?? ""}` })
        if (!Array.isArray(phase.tasks)) continue
        for (const task of phase.tasks) {
            if (!isRecord(task)) continue
            const raw = task.status
            const status = raw === "completed" || raw === "in_progress" || raw === "abandoned" ? raw : "pending"
            items.push({ status: status, icon: TASK_ICONS[status], text: str(task.content) ?? "" })
        }
    }
    return items.length === 0 ? null : { b: "todo", items: items }
}

const todo = {
    summary: (p) => {
        const ops = toOps(p.args)
        const counts = {}
        const order = []
        let firstTask = null
        for (const entry of ops) {
            if (!isRecord(entry)) continue
            const op = str(entry.op) ?? "update"
            if (counts[op] === undefined) {
                counts[op] = 0
                order.push(op)
            }
            counts[op]++
            if (firstTask === null) {
                firstTask = str(entry.task) ?? str(entry.phase)
                if (firstTask === null && Array.isArray(entry.list)) {
                    const headEntry = entry.list.find(isRecord)
                    if (headEntry && Array.isArray(headEntry.items)) firstTask = str(headEntry.items[0])
                }
            }
        }
        const labels = order.map((op) => (counts[op] > 1 ? `${op}×${counts[op]}` : op))
        const runs = (labels.length > 0 ? labels : ["update"]).map((t) => badge(t))
        if (firstTask !== null) runs.push(run(` ${truncate(normalizeWs(firstTask), 60)}`))
        return runs
    },
    body: (p) => {
        const ops = toOps(p.args)
        const rec = detailsRecord(p.result)
        const phases = rec && Array.isArray(rec.phases) && !(p.result && p.result.isError) ? rec.phases : null
        return ops.map(opRow).concat([phases !== null ? board(phases) : resultText(p.result, { maxLines: 8 })])
    },
}

// —— tools/task.tsx ——

const MISSING_YIELD_PREFIX = "SYSTEM WARNING: Subagent exited without calling yield tool"

function taskItems(args) {
    const raw = args.tasks
    if (Array.isArray(raw)) {
        const items = []
        for (const entry of raw) {
            if (!isRecord(entry)) continue
            items.push({ id: str(entry.id), description: str(entry.description), assignment: str(entry.assignment), isolated: entry.isolated === true })
        }
        return items
    }
    const flat = { id: str(args.id), description: str(args.description), assignment: str(args.assignment), isolated: args.isolated === true }
    return flat.id || flat.description || flat.assignment ? [flat] : []
}

const taskIdLabel = (id) => (id.includes(".") ? id.split(".").join(">") : id)

export function fmtDuration(ms) {
    if (ms < 1000) return `${Math.round(ms)}ms`
    const s = ms / 1000
    if (s < 60) return `${s < 10 ? s.toFixed(1) : Math.round(s)}s`
    return `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`
}

const fmtCount = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))

function resultStatus(res) {
    if (res.aborted === true) return { label: "aborted", tone: "err" }
    if (num(res.exitCode) === 0) return str(res.error) ? { label: "merge failed", tone: "warn" } : { label: "done", tone: "ok" }
    return { label: "failed", tone: "err" }
}

function agentResult(res) {
    const status = resultStatus(res)
    const id = str(res.id) ?? "agent"
    const description = str(res.description)
    const stats = []
    const tokens = num(res.tokens)
    if (tokens) stats.push(`${fmtCount(tokens)} tok`)
    const requests = num(res.requests)
    if (requests) stats.push(`${requests} req`)
    const durationMs = num(res.durationMs)
    if (durationMs != null) stats.push(fmtDuration(durationMs))
    const model = str(res.resolvedModel)
    if (model) stats.push(model)
    let output = str(res.output) ?? ""
    let warning = null
    const nl = output.indexOf("\n")
    const firstLine = (nl === -1 ? output : output.slice(0, nl)).trim()
    if (firstLine.startsWith(MISSING_YIELD_PREFIX)) {
        warning = firstLine
        output = nl === -1 ? "" : output.slice(nl + 1).replace(/^\s*\n+/, "")
    }
    const error = str(res.error)
    const aborted = res.aborted === true
    const abortReason = str(res.abortReason)
    const patchPath = str(res.patchPath)
    const branchName = str(res.branchName)
    const runs = [badge(status.label, status.tone), run(" ")]
    if (res.truncated === true) runs.push(badge("truncated", "warn"))
    runs.push(run(" "))
    if (description) runs.push(run(truncate(normalizeWs(description), 96)))
    runs.push(run(" "))
    if (stats.length > 0) runs.push(run(stats.join(" · "), "faint"))
    return [
        row([agentChip(id)], runs),
        warning ? note("warn", warning) : null,
        aborted && abortReason ? note("err", abortReason) : null,
        output.trim() !== "" ? outBlock(output, { maxLines: 6, error: status.tone === "err" }) : null,
        error && !aborted && error !== abortReason ? note(status.tone === "warn" ? "warn" : "err", error) : null,
        patchPath ? { b: "faint", text: `patch: ${patchPath}` } : null,
        !patchPath && branchName ? { b: "faint", text: `branch: ${branchName}` } : null,
    ]
}

function agentProgress(progress) {
    const status = str(progress.status) ?? "running"
    const tone = status === "completed" ? "ok" : status === "failed" || status === "aborted" ? "err" : status === "running" ? "accent" : ""
    const id = str(progress.id) ?? "agent"
    const description = str(progress.description)
    const intent = str(progress.lastIntent) ?? str(progress.currentTool)
    const bits = []
    const toolCount = num(progress.toolCount)
    if (toolCount) bits.push(`${toolCount} tools`)
    const tokens = num(progress.tokens)
    if (tokens) bits.push(`${fmtCount(tokens)} tok`)
    const durationMs = num(progress.durationMs)
    if (durationMs) bits.push(fmtDuration(durationMs))
    const runs = [badge(status, tone), run(" ")]
    if (description) runs.push(run(truncate(normalizeWs(description), 96)))
    runs.push(run(" "))
    if (intent) runs.push(run(truncate(normalizeWs(intent), 64), "muted"))
    runs.push(run(" "))
    if (bits.length > 0) runs.push(run(bits.join(" · "), "faint"))
    return row([agentChip(id)], runs)
}

const task = {
    summary: (p) => {
        const agent = str(p.args.agent)
        const resume = str(p.args.resume)
        const tasks = taskItems(p.args)
        const first = tasks.length > 0 ? tasks[0] : null
        const label = first ? (first.description ?? first.id) : null
        const runs = []
        if (agent) runs.push(badge(agent, "accent"))
        if (!agent && resume) runs.push(badge(`resume ${resume}`))
        if (label) runs.push(run(truncate(normalizeWs(label), 72), "muted"))
        if (tasks.length > 1) runs.push(badge(`${tasks.length} tasks`))
        return runs
    },
    body: (p) => {
        const resume = str(p.args.resume)
        const context = str(p.args.context)
        const tasks = taskItems(p.args)
        const details = detailsRecord(p.result)
        const results = details && Array.isArray(details.results) ? details.results.filter(isRecord) : []
        const progress = details && Array.isArray(details.progress) ? details.progress.filter(isRecord) : []
        const showProgress = results.length === 0 && progress.length > 0
        let blocks = []
        if (resume) blocks.push(badgesBlock([badge(`resume ${resume}`)]))
        if (context) blocks.push(outBlock(context, { maxLines: 4, title: "context" }))
        tasks.forEach((t, i) => {
            const runs = []
            if (t.isolated) runs.push(badge("isolated"))
            runs.push(run(" "))
            if (t.description) runs.push(run(truncate(normalizeWs(t.description), 120)))
            blocks.push(row([t.id ? agentChip(t.id) : badge(`#${i + 1}`, "accent")], runs))
            if (t.assignment) blocks.push(outBlock(t.assignment, { maxLines: 6, title: "assignment" }))
        })
        const ordered = results.slice().sort(
            (a, b) => (num(a.durationMs) ?? 0) - (num(b.durationMs) ?? 0) || (num(a.index) ?? 0) - (num(b.index) ?? 0))
        for (const res of ordered) blocks = blocks.concat(agentResult(res))
        if (results.length > 0) {
            let ok = 0
            let mergeFailed = 0
            let aborted = 0
            let failed = 0
            for (const res of results) {
                const label = resultStatus(res).label
                if (label === "done") ok++
                else if (label === "merge failed") mergeFailed++
                else if (label === "aborted") aborted++
                else failed++
            }
            const total = details ? num(details.totalDurationMs) : null
            const runs = []
            if (ok > 0) runs.push(badge(`${ok} succeeded`, "ok"))
            runs.push(run(" "))
            if (mergeFailed > 0) runs.push(badge(`${mergeFailed} merge failed`, "warn"))
            runs.push(run(" "))
            if (failed > 0) runs.push(badge(`${failed} failed`, "err"))
            runs.push(run(" "))
            if (aborted > 0) runs.push(badge(`${aborted} aborted`, "err"))
            runs.push(run(" "))
            if (total != null) runs.push(run(fmtDuration(total), "faint"))
            blocks.push(row(null, runs))
        }
        if (showProgress) for (const one of progress) blocks.push(agentProgress(one))
        if (ordered.length === 0 && !showProgress) blocks.push(resultText(p.result, { maxLines: 12 }))
        return blocks
    },
}

// —— tools/job.tsx (drawn for `wait`) ——

function idList(value) {
    if (!Array.isArray(value)) return []
    const out = []
    for (const item of value) {
        const id = str(item)
        if (id) out.push(id)
    }
    return out
}

function pollIds(args) {
    const poll = idList(args.poll)
    if (poll.length > 0) return poll
    const jobs = idList(args.jobs)
    return jobs.length > 0 ? jobs : idList(args.jobIds)
}

function cancelIds(args) {
    const cancel = idList(args.cancel)
    if (cancel.length > 0) return cancel
    const single = str(args.jobId)
    return single ? [single] : []
}

const groupLabel = (verb, ids) => (ids.length <= 2 ? `${verb} ${ids.join(", ")}` : `${verb} ${ids.length}`)

function jobsOf(details) {
    const raw = details ? details.jobs : undefined
    if (!Array.isArray(raw)) return []
    const out = []
    for (const value of raw) {
        if (!isRecord(value)) continue
        const id = str(value.id)
        if (!id) continue
        out.push({
            id: id, type: str(value.type) ?? "", status: str(value.status) ?? "", label: str(value.label) ?? "",
            intent: str(value.intent) ?? "", durationMs: num(value.durationMs) ?? 0, resultText: str(value.resultText) ?? "",
            errorText: str(value.errorText) ?? "",
        })
    }
    return out
}

function cancelOutcomesOf(details) {
    const raw = details ? details.cancelled : undefined
    if (!Array.isArray(raw)) return []
    const out = []
    for (const item of raw) {
        if (!isRecord(item)) continue
        const id = str(item.id)
        if (id) out.push({ id: id, status: str(item.status) ?? "" })
    }
    return out
}

const JOB_TONES = { completed: "ok", failed: "err", cancelled: "warn", running: "accent" }
const jobTone = (status) => (Object.prototype.hasOwnProperty.call(JOB_TONES, status) ? JOB_TONES[status] : "")
const JOB_ORDER = { running: 0, failed: 1, cancelled: 2, completed: 3 }
const jobOrder = (status) => (Object.prototype.hasOwnProperty.call(JOB_ORDER, status) ? JOB_ORDER[status] : 4)

function jobDuration(ms) {
    if (ms < 1000) return `${Math.round(ms)}ms`
    const s = ms / 1000
    if (s < 60) return `${s.toFixed(1)}s`
    return `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`
}

function stripTaskResultEnvelope(text) {
    if (!text.startsWith("<task-result")) return text
    const found = /<(output|preview)(?:\s[^>]*)?>\n?([\s\S]*?)\n?<\/\1>/.exec(text)
    const body = found ? found[2] : undefined
    return (body && body.trim()) || text
}

function jobRow(job) {
    const tone = jobTone(job.status)
    const label = normalizeWs(job.intent) || normalizeWs(job.label) || "(no label)"
    const rawPreview = job.errorText.trim() || job.resultText.trim()
    const preview = rawPreview ? truncate(normalizeWs(stripTaskResultEnvelope(rawPreview)), 160) : ""
    const runs = []
    if (job.type) runs.push(badge(job.type, tone))
    if (label !== job.id) runs.push(run(` ${job.id}`, "path"))
    runs.push(run(` ${truncate(label, 80)}`))
    if (job.durationMs > 0) runs.push(run(` ${jobDuration(job.durationMs)}`, "faint"))
    if (preview) runs.push(run(` — ${preview}`, job.errorText ? "err" : "faint"))
    return row([badge(job.status || "?", tone)], runs)
}

const job = {
    summary: (p) => {
        const poll = pollIds(p.args)
        const cancel = cancelIds(p.args)
        const items = []
        if (p.args.list === true) items.push(badge("list", "accent"))
        if (cancel.length > 0) items.push(badge(groupLabel("cancel", cancel), "warn"))
        if (poll.length > 0) items.push(badge(groupLabel("poll", poll), "accent"))
        return items.length === 0 ? [run("all running jobs", "muted")] : items
    },
    body: (p) => {
        const poll = pollIds(p.args)
        const cancel = cancelIds(p.args)
        const details = detailsRecord(p.result)
        const jobs = jobsOf(details)
        const badOutcomes = cancelOutcomesOf(details).filter((o) => o.status !== "cancelled" && o.status !== "")
        let running = 0
        let completed = 0
        let failed = 0
        let cancelled = 0
        for (const one of jobs) {
            if (one.status === "running") running++
            else if (one.status === "completed") completed++
            else if (one.status === "failed") failed++
            else if (one.status === "cancelled") cancelled++
        }
        const sorted = jobs.slice().sort((a, b) => jobOrder(a.status) - jobOrder(b.status) || b.durationMs - a.durationMs)
        const blocks = []
        if (p.args.list === true) blocks.push(row([run("list")], [run("all jobs")]))
        if (poll.length > 0) blocks.push(row([run("poll")], [run(poll.join(", "))]))
        if (cancel.length > 0) blocks.push(row([run("cancel")], [run(cancel.join(", "))]))
        if (jobs.length > 0) {
            blocks.push(badgesBlock([
                running > 0 && badge(running === jobs.length ? `waiting on ${running}` : `waiting on ${running} of ${jobs.length}`, "accent"),
                completed > 0 && badge(`${completed} done`, "ok"),
                failed > 0 && badge(`${failed} failed`, "err"),
                cancelled > 0 && badge(`${cancelled} cancelled`, "warn"),
            ]))
            for (const one of sorted) blocks.push(jobRow(one))
        }
        if (badOutcomes.length > 0) blocks.push(note("warn", badOutcomes.map((o) => `${o.id}: ${o.status.replace(/_/g, " ")}`).join(" · ")))
        blocks.push(resultText(p.result, { maxLines: 10, title: jobs.length > 0 ? "snapshot" : undefined }))
        return blocks
    },
}

// —— tools/irc.tsx (drawn for `wait`) ——

function parseReceipts(value) {
    if (!Array.isArray(value)) return []
    const out = []
    for (const item of value) {
        if (!isRecord(item)) continue
        const to = str(item.to)
        const outcome = str(item.outcome)
        if (to === null || outcome === null) continue
        out.push({ to: to, outcome: outcome, error: str(item.error) ?? undefined })
    }
    return out
}

function parseMsg(value) {
    if (!isRecord(value)) return null
    const from = str(value.from)
    const body = str(value.body)
    if (from === null || body === null) return null
    return { from: from, body: body, replyTo: str(value.replyTo) ?? undefined }
}

function parseInbox(value) {
    if (!Array.isArray(value)) return []
    const out = []
    for (const item of value) {
        const msg = parseMsg(item)
        if (msg) out.push(msg)
    }
    return out
}

const PEER_ORDER = { running: 0, idle: 1, parked: 2 }
const peerOrder = (status) => (Object.prototype.hasOwnProperty.call(PEER_ORDER, status) ? PEER_ORDER[status] : 9)

function parsePeers(value) {
    if (!Array.isArray(value)) return []
    const out = []
    for (const item of value) {
        if (!isRecord(item)) continue
        const id = str(item.id)
        if (id === null) continue
        out.push({
            id: id, kind: str(item.kind) ?? "?", status: str(item.status) ?? "?", parentId: str(item.parentId) ?? undefined,
            unread: typeof item.unread === "number" && Number.isFinite(item.unread) ? item.unread : 0,
        })
    }
    return out.sort((a, b) => peerOrder(a.status) - peerOrder(b.status))
}

const OUTCOME_TONES = { woken: "ok", revived: "warn", injected: "accent", failed: "err" }
const outcomeTone = (outcome) => (Object.prototype.hasOwnProperty.call(OUTCOME_TONES, outcome) ? OUTCOME_TONES[outcome] : "")
const peerTone = (status) => (status === "running" ? "accent" : status === "idle" ? "ok" : status === "parked" ? "" : "err")

function messageRow(key, msg) {
    const runs = [run(msg.body)]
    if (msg.replyTo) runs.push(run(" "), badge("reply"))
    return row([run(key)], runs)
}

const irc = {
    summary: (p) => {
        const op = str(p.args.op) ?? "?"
        const d = detailsRecord(p.result)
        const opBadge = badge(op, p.result && p.result.isError ? "err" : op === "send" ? "accent" : "")
        if (op === "send") {
            const to = str(p.args.to)
            const message = str(p.args.message)
            const runs = [opBadge, run(" ")]
            if (to) runs.push(run(`→ ${to}`, "pattern"))
            runs.push(run(" "))
            if (message) runs.push(run(truncate(normalizeWs(message), 80), "muted"))
            return runs
        }
        if (op === "wait") {
            const waited = d ? parseInbox(d.waited) : []
            if (waited.length > 0) {
                const senders = []
                for (const msg of waited) if (!senders.includes(msg.from)) senders.push(msg.from)
                return [opBadge, run(" "), run(`← ${senders.join(", ")}`, "pattern"), run(" "),
                    run(waited.length === 1 ? truncate(normalizeWs(waited[0].body), 80) : `${waited.length} messages`, "muted")]
            }
            const runs = [opBadge, run(" "), run(`← ${str(p.args.from) ?? "anyone"}`, "pattern")]
            if (d && d.waited === null) runs.push(run(" "), badge("timed out", "warn"))
            return runs
        }
        if (op === "inbox") {
            const inbox = d ? parseInbox(d.inbox) : []
            const runs = [opBadge, run(" ")]
            if (p.args.peek === true) runs.push(badge("peek"))
            runs.push(run(" "))
            if (d) runs.push(run(inbox.length === 0 ? "empty" : `${inbox.length} ${inbox.length === 1 ? "message" : "messages"}`, "muted"))
            return runs
        }
        if (op === "list") {
            const peers = d ? parsePeers(d.peers) : []
            let unread = 0
            for (const peer of peers) unread += peer.unread
            const runs = [opBadge, run(" ")]
            if (d) runs.push(run(peers.length === 1 ? "1 peer" : `${peers.length} peers`, "muted"))
            if (unread > 0) runs.push(run(" "), badge(`${unread} unread`, "warn"))
            return runs
        }
        return [opBadge]
    },
    body: (p) => {
        const args = p.args
        const op = str(args.op)
        const to = str(args.to)
        const from = str(args.from)
        const message = str(args.message)
        const d = detailsRecord(p.result)
        const receipts = parseReceipts(d ? d.receipts : undefined)
        const waited = parseInbox(d ? d.waited : undefined)
        const timedOut = d ? d.waited === null : false
        const inbox = parseInbox(d ? d.inbox : undefined)
        const peers = parsePeers(d ? d.peers : undefined)
        const structured = receipts.length > 0 || waited.length > 0 || timedOut || inbox.length > 0 || peers.length > 0
        const blocks = [
            badgesBlock([
                op ?? "?",
                to && `to ${to}`,
                op === "wait" && from && `from ${from}`,
                to === "all" && "broadcast",
                args.await === true && "await reply",
                str(args.replyTo) && "reply",
                args.peek === true && "peek",
            ]),
            message ? note("", message) : null,
        ]
        for (const receipt of receipts) {
            const runs = [badge(receipt.outcome, outcomeTone(receipt.outcome))]
            if (receipt.error) runs.push(run(` — ${receipt.error}`, "err"))
            blocks.push(row([run(receipt.to)], runs))
        }
        for (const msg of waited) blocks.push(messageRow(`← ${msg.from}`, msg))
        if (timedOut) blocks.push(note("warn", "No reply yet — they may answer later; check inbox or wait again."))
        for (const msg of inbox) blocks.push(messageRow(msg.from, msg))
        for (const peer of peers) {
            const runs = [badge(peer.status, peerTone(peer.status)), run(" "),
                run(peer.parentId ? `${peer.kind} · of ${peer.parentId}` : peer.kind, "faint")]
            if (peer.unread > 0) runs.push(run(" "), badge(`${peer.unread} unread`, "warn"))
            blocks.push(row([run(peer.id)], runs))
        }
        if (!structured || (p.result && p.result.isError)) blocks.push(resultText(p.result, { maxLines: 8 }))
        return blocks
    },
}

// —— tools/wait.tsx: a message from a peer as irc's wait, else the jobs ——

const waitTool = {
    summary: (p) => {
        const d = detailsRecord(p.result)
        return d && d.waited ? irc.summary(Object.assign({}, p, { args: { op: "wait" } })) : job.summary(Object.assign({}, p, { args: { poll: [] } }))
    },
    body: (p) => {
        const d = detailsRecord(p.result)
        return d && d.waited ? irc.body(Object.assign({}, p, { args: { op: "wait" } })) : job.body(Object.assign({}, p, { args: { poll: [] } }))
    },
}

// —— tools/memory-reflect.tsx, memory-retain.tsx, memory-recall.tsx ——

const reflect = {
    summary: (p) => {
        const query = str(p.args.query)
        return [run(query ? truncate(normalizeWs(query), 96) : "")]
    },
    body: (p) => {
        const query = str(p.args.query) ?? ""
        const context = str(p.args.context) ?? ""
        const failedSilently = p.result !== undefined && p.result.isError === true && !resultTextOf(p.result)
        return [
            query ? outBlock(query, { title: "query", maxLines: 4 }) : null,
            context ? outBlock(context, { title: "context", maxLines: 6 }) : null,
            failedSilently ? note("err", "Reflect failed") : resultText(p.result, { maxLines: 12 }),
        ]
    },
}

function retainItems(args) {
    const raw = args.items
    if (raw === undefined) return []
    if (!Array.isArray(raw)) return null
    const items = []
    for (const entry of raw) {
        if (!isRecord(entry)) continue
        const content = replaceTabs((str(entry.content) ?? "").trim())
        if (!content) continue
        items.push({ content: content, context: str(entry.context) })
    }
    return items
}

const memoriesWord = (count) => (count === 1 ? "1 memory" : `${count} memories`)

const retain = {
    summary: (p) => {
        const items = retainItems(p.args)
        if (items === null) return [invalid("items")]
        const details = detailsRecord(p.result)
        const count = num(details ? details.count : undefined) ?? items.length
        const first = items[0] ? truncate(normalizeWs(items[0].content), 80) : ""
        return [badge(memoriesWord(count), "accent"), first ? run(first) : null]
    },
    body: (p) => {
        const items = retainItems(p.args)
        const details = detailsRecord(p.result)
        const count = num(details ? details.count : undefined)
        let confirmation = null
        if (p.result && p.result.isError !== true) {
            const text = resultTextOf(p.result).trim().replace(/\.$/, "")
            confirmation = text || (count !== null ? `${memoriesWord(count)} retained` : null)
        }
        let blocks = []
        if (items === null) blocks.push({ b: "line", runs: [invalid("items")] })
        else blocks = items.map((item) => row(null, item.context ? [run(item.content), run(` — ${item.context}`, "faint")] : [run(item.content)]))
        blocks.push(confirmation ? { b: "line", runs: [badge(confirmation, "ok")] } : resultText(p.result, { maxLines: 6 }))
        return blocks
    },
}

function foundCount(p) {
    if (!p.result || p.result.isError) return null
    const match = resultTextOf(p.result).match(/^Found (\d+) relevant/)
    return match ? Number(match[1]) : 0
}

function parseRecallEntry(raw) {
    let text = raw.replace(/^-\s+/, "").trim()
    let date = null
    let type = null
    const dateMatch = text.match(/\s\(([^()]+)\)$/)
    if (dateMatch) {
        date = dateMatch[1] ?? null
        text = text.slice(0, -dateMatch[0].length)
    }
    const typeMatch = text.match(/\s\[([^[\]]+)\]$/)
    if (typeMatch) {
        type = typeMatch[1] ?? null
        text = text.slice(0, -typeMatch[0].length)
    }
    return { text: text, type: type, date: date }
}

const recall = {
    summary: (p) => {
        const query = str(p.args.query)
        const found = foundCount(p)
        const runs = [query !== null ? run(truncate(normalizeWs(query), 96)) : invalid("query")]
        if (found !== null) runs.push(run(" "), found > 0 ? badge(`${found} found`, "accent") : badge("no matches", "warn"))
        return runs
    },
    body: (p) => {
        const query = str(p.args.query) ?? ""
        const text = resultTextOf(p.result)
        const found = foundCount(p)
        let asOf = null
        let entries = []
        if (found !== null && found > 0) {
            const at = text.match(/\(as of ([^()]+) UTC\)/)
            asOf = at ? (at[1] ?? null) : null
            entries = text.replace(/^[^\n]*\n+/, "").split(/\n{2,}/).map(parseRecallEntry).filter((entry) => entry.text.length > 0)
        }
        const blocks = [query ? outBlock(query, { title: "query", maxLines: 4 }) : null]
        if (entries.length > 0) {
            if (asOf) blocks.push(badgesBlock([`as of ${asOf} UTC`]))
            for (const entry of entries)
                blocks.push(row(null, [run(entry.text)].concat(present([entry.type, entry.date]).map((t) => badge(t)))))
        } else {
            blocks.push(resultText(p.result, { maxLines: 12 }))
        }
        return blocks
    },
}

// —— tools/yield.tsx, report-tool-issue.tsx ——

const yieldTool = {
    summary: (p) => [run(argsDigest(p.args.data ?? p.args))],
    body: (p) => {
        let dataText = ""
        if (p.args.data !== undefined) {
            try {
                dataText = JSON.stringify(p.args.data, null, 2) ?? ""
            } catch (error) {
                dataText = String(p.args.data)
            }
        }
        return [
            dataText ? outBlock(dataText, { lang: "json", variant: "code", maxLines: 12 }) : null,
            resultText(p.result, { maxLines: 6 }),
        ]
    },
}

const reportToolIssue = {
    summary: (p) => {
        const toolName = str(p.args.tool)
        const report = str(p.args.report)
        if (!toolName && !report) return [invalid("report")]
        return [toolName ? badge(toolName, "warn") : null, report ? run(` ${truncate(normalizeWs(report), 80)}`) : null]
    },
    body: (p) => {
        const report = str(p.args.report)
        return [report ? note("warn", report) : null, resultText(p.result, { maxLines: 4 })]
    },
}

// —— tools/fetch.tsx ——

function fetchDetails(record) {
    if (!record) return null
    const notes = []
    if (Array.isArray(record.notes)) {
        for (const one of record.notes) {
            const text = str(one)
            if (text) notes.push(text)
        }
    }
    return {
        url: str(record.url), finalUrl: str(record.finalUrl), contentType: str(record.contentType), method: str(record.method),
        truncated: record.truncated === true, notes: notes,
    }
}

const fetchTool = {
    summary: (p) => {
        const url = str(p.args.url) ?? str(p.args.path)
        const method = (str(p.args.method) ?? "").toUpperCase()
        const details = fetchDetails(detailsRecord(p.result))
        const runs = [url ? run(truncate(url, 90), "path") : invalid("url")]
        if (method && method !== "GET") runs.push(run(" "), badge(method, "accent"))
        if (p.args.raw === true) runs.push(run(" "), badge("raw"))
        if (details && details.truncated) runs.push(run(" "), badge("truncated", "warn"))
        return runs
    },
    body: (p) => {
        const url = str(p.args.url) ?? str(p.args.path)
        const method = (str(p.args.method) ?? "").toUpperCase()
        const timeout = num(p.args.timeout)
        const details = fetchDetails(detailsRecord(p.result))
        const redirected = Boolean(details && details.finalUrl && details.url && details.finalUrl !== details.url)
        const pairs = [{ k: "url", runs: [url ? run(url) : invalid("url")] }]
        const add = (k, value) => {
            if (value === null || value === undefined || value === "" || value === false) return
            pairs.push({ k: k, runs: [typeof value === "string" ? run(value) : value] })
        }
        add("method", method && method !== "GET" && badge(method, "accent"))
        add("raw", p.args.raw === true && badge("raw"))
        add("timeout", timeout != null && `${timeout}s`)
        add("final url", redirected && details.finalUrl)
        add("content-type", details ? details.contentType : null)
        add("via", details ? details.method : null)
        add("notes", details && details.notes.length > 0 && details.notes.join("; "))
        add("truncated", details && details.truncated && badge("output truncated", "warn"))
        return [{ b: "kv", pairs: pairs }, resultText(p.result, { maxLines: 12, lang: "markdown" })]
    },
}

// —— tools/browser.tsx ——

function browserDetails(result) {
    const d = detailsRecord(result)
    return {
        action: d ? str(d.action) : null, name: d ? str(d.name) : null, url: d ? str(d.url) : null,
        browser: d ? str(d.browser) : null,
    }
}

const BROWSER_TONES = { open: "ok", run: "accent", close: "warn" }
const browserTone = (action) => (Object.prototype.hasOwnProperty.call(BROWSER_TONES, action) ? BROWSER_TONES[action] : "")

const browser = {
    summary: (p) => {
        const details = browserDetails(p.result)
        const action = str(p.args.action) ?? details.action ?? "?"
        const closeAll = action === "close" && (p.args.all === true || (str(p.args.name) === null && details.name === null))
        const tab = details.name ?? str(p.args.name) ?? "main"
        const url = details.url ?? str(p.args.url)
        return [
            badge(action, browserTone(action)),
            run(closeAll ? "all tabs" : tab),
            p.args.kill === true ? badge("kill", "err") : null,
            url ? run(truncate(shortenPath(url), 72), "faint") : null,
        ]
    },
    body: (p) => {
        const args = p.args
        const details = browserDetails(p.result)
        const action = str(args.action) ?? details.action
        const app = isRecord(args.app) ? { path: str(args.app.path), cdpUrl: str(args.app.cdp_url), target: str(args.app.target) } : null
        const tab = details.name ?? str(args.name)
        const url = details.url ?? str(args.url)
        const browserDesc = app && app.cdpUrl ? `connected ${app.cdpUrl}` : app && app.path ? `spawned ${shortenPath(app.path)}` : details.browser
        const viewport = isRecord(args.viewport) ? args.viewport : null
        const vpWidth = viewport ? num(viewport.width) : null
        const vpHeight = viewport ? num(viewport.height) : null
        const vpScale = viewport ? num(viewport.scale) : null
        const code = str(args.code)
        return [
            badgesBlock([
                tab !== null && badge(`tab ${tab}`),
                url && badge(truncate(shortenPath(url), 120), "accent"),
                browserDesc && badge(browserDesc),
                app && app.target && badge(`target ${app.target}`),
                args.all === true && badge("all", "warn"),
                args.kill === true && badge("kill", "err"),
                vpWidth !== null && vpHeight !== null && badge(`${vpWidth}×${vpHeight}${vpScale !== null ? `@${vpScale}x` : ""}`),
            ]),
            action === "run" && code !== null ? codeBlock(code.replace(/\s+$/, ""), "javascript") : null,
            resultImages(p.result),
            resultText(p.result, { maxLines: 10 }),
        ]
    },
}

// —— tools/ask.tsx ——

const HTML_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }

function htmlText(fragment) {
    const decoded = fragment.replace(/<[^>]*>?/g, " ").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code) => {
        if (code[0] !== "#") {
            const name = code.toLowerCase()
            return Object.prototype.hasOwnProperty.call(HTML_ENTITIES, name) ? HTML_ENTITIES[name] : entity
        }
        const point = code[1] === "x" || code[1] === "X" ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1))
        return Number.isInteger(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity
    })
    return normalizeWs(decoded)
}

/** A form's legends, else the caption before its first control, and how many named controls it has. */
function formOutline(html) {
    const names = []
    const controls = /<(input|select|textarea)\b([^>]*)>?/gi
    let match
    while ((match = controls.exec(html)) !== null) {
        const attrs = match[2] ?? ""
        if (/\btype\s*=\s*["']?(hidden|submit|button|reset|image)\b/i.test(attrs)) continue
        const name = /\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs)
        const value = name ? (name[1] ?? name[2] ?? name[3]) : undefined
        if (value && !names.includes(value)) names.push(value)
    }
    const legends = []
    const legend = /<legend\b[^>]*>([\s\S]*?)(?:<\/legend>|$)/gi
    while ((match = legend.exec(html)) !== null) {
        const words = htmlText(match[1] ?? "")
        if (words) legends.push(words)
    }
    if (legends.length > 0) return { headings: legends, fields: names.length }
    const first = /<(?:p|label|h[1-6])\b[^>]*>([\s\S]*?)(?:<(?:input|select|textarea|\/p|\/label|\/h[1-6])\b|$)/i.exec(html)
    const caption = first ? htmlText(first[1] ?? "") : ""
    return { headings: caption ? [caption] : [], fields: names.length }
}

function answersOf(details) {
    if (!details || !Array.isArray(details.answers)) return null
    const out = []
    for (const entry of details.answers) {
        if (!isRecord(entry)) continue
        const question = str(entry.question)
        const answer = str(entry.answer)
        if (question !== null && answer !== null) out.push({ question: question, answer: answer })
    }
    return out
}

const ask = {
    summary: (p) => {
        const html = str(p.args.html)
        const answers = answersOf(detailsRecord(p.result))
        const outline = html ? formOutline(html) : { headings: [], fields: 0 }
        const first = (answers && answers[0] ? answers[0].question : undefined) ?? outline.headings[0]
        if (!first) return html === null && !p.result ? [invalid("html")] : []
        const count = answers ? answers.length : outline.fields
        return [run(truncate(normalizeWs(first), 70)), count > 1 ? badge(`${count} fields`) : null]
    },
    body: (p) => {
        const details = detailsRecord(p.result)
        const answers = answersOf(details)
        if (answers) {
            const blocks = []
            for (const entry of answers) {
                blocks.push(row(null, [run(entry.question)]))
                blocks.push(entry.answer ? row([run("✓", "ok")], [run(entry.answer)]) : row([run("—")], [run("(no answer)", "faint")]))
            }
            if (details && details.timedOut === true) blocks.push(note("warn", "auto-selected after timeout — not a user choice"))
            return blocks
        }
        if (p.result) return [resultText(p.result, { maxLines: 10 })]
        const html = str(p.args.html)
        if (html === null) return [{ b: "line", runs: [invalid("html")] }]
        return formOutline(html).headings.map((heading) => row(null, [run(heading)]))
    },
}

// —— tools/generate-image.tsx ——

/** The result with the pictures of `details.images` (files, as the row carries them) after its own. */
function withDetailImages(result) {
    const details = detailsRecord(result)
    if (!result || !details || !Array.isArray(details.images)) return result
    const extra = details.images
        .filter((image) => isRecord(image) && typeof image.src === "string")
        .map((image) => ({ type: "image", src: image.src, mimeType: image.mimeType }))
    if (extra.length === 0) return result
    return { content: result.content.concat(extra), details: result.details, isError: result.isError }
}

const PROMPT_FIELDS = [["subject", "subject"], ["action", "action"], ["scene", "scene"], ["composition", "composition"],
    ["lighting", "lighting"], ["style", "style"], ["text", "text"], ["aspect_ratio", "aspect"], ["image_size", "size"]]

const generateImage = {
    summary: (p) => {
        const subject = str(p.args.subject)
        const aspect = str(p.args.aspect_ratio)
        const changes = Array.isArray(p.args.changes) ? p.args.changes.length : 0
        return [
            subject ? run(truncate(normalizeWs(subject), 80)) : p.args.subject !== undefined ? invalid("subject") : null,
            run(" "),
            aspect ? badge(aspect) : null,
            changes > 0 ? badge(`edit ×${changes}`, "accent") : null,
        ]
    },
    body: (p) => {
        const args = p.args
        const changes = Array.isArray(args.changes) ? args.changes : null
        const inputs = Array.isArray(args.input) ? args.input : null
        const details = detailsRecord(p.result)
        const provider = str(details ? details.provider : undefined)
        const model = str(details ? details.model : undefined)
        const revised = str(details ? details.revisedPrompt : undefined)
        const paths = details && Array.isArray(details.imagePaths) ? details.imagePaths.filter((x) => typeof x === "string") : []
        const merged = withDetailImages(p.result)
        const pairs = []
        for (const field of PROMPT_FIELDS) {
            const value = args[field[0]]
            if (value === undefined) continue
            const text = str(value)
            if (text === "") continue
            pairs.push({ k: field[1], runs: [text !== null ? run(text) : invalid(field[1])] })
        }
        const blocks = [pairs.length > 0 ? { b: "kv", pairs: pairs } : null]
        if (changes)
            changes.forEach((change, i) => blocks.push(row(i === 0 ? [run("changes")] : null, [typeof change === "string" ? run(change) : invalid("change")])))
        if (inputs)
            inputs.forEach((input, i) => {
                const path = isRecord(input) ? str(input.path) : null
                const mime = isRecord(input) ? str(input.mime_type) : null
                const runs = !isRecord(input) ? [invalid("input")] : path ? pathRuns(path) : [run(`base64 image${mime ? ` (${mime})` : ""}`)]
                blocks.push(row(i === 0 ? [run("input")] : null, runs))
            })
        if (provider || model) blocks.push(badgesBlock([provider, model]))
        if (revised) blocks.push(note("", `revised: ${truncate(revised, 400)}`))
        blocks.push(resultImages(merged))
        paths.forEach((one, i) => blocks.push(row(i === 0 ? [run("saved")] : null, pathRuns(one))))
        if (resultImagesOf(merged).length === 0) blocks.push(resultText(p.result, { maxLines: 8 }))
        return blocks
    },
}

// —— tools/ast-grep.tsx ——

function patternsOf(args) {
    if (typeof args.pat === "string") return [args.pat]
    if (Array.isArray(args.pat)) return args.pat.filter((x) => typeof x === "string")
    return []
}

const astGrep = {
    summary: (p) => {
        const patterns = patternsOf(p.args)
        const paths = scopePaths(p.args)
        const lang = str(p.args.lang)
        let runs = [run(patterns.length ? truncate(normalizeWs(patterns[0]), 64) : "?", "pattern")]
        if (patterns.length > 1) runs.push(run(`+${patterns.length - 1}`, "faint"))
        if (paths.length > 0) runs = runs.concat(pathRuns(paths[0]))
        if (paths.length > 1) runs.push(run(`+${paths.length - 1}`, "faint"))
        if (lang) runs.push(badge(lang, "accent"))
        return runs
    },
    body: (p) => {
        const args = p.args
        const result = p.result
        const patterns = patternsOf(args)
        const paths = scopePaths(args)
        const lang = str(args.lang)
        const g = str(args.glob)
        const sel = str(args.sel)
        const skip = num(args.skip)
        const details = detailsRecord(result)
        const matchCount = num(details ? details.matchCount : undefined)
        const fileCount = num(details ? details.fileCount : undefined)
        const filesSearched = num(details ? details.filesSearched : undefined)
        const limitReached = details !== null && details.limitReached === true
        const scopePath = str(details ? details.scopePath : undefined)
        const parseErrors = details && Array.isArray(details.parseErrors) ? details.parseErrors.filter((e) => typeof e === "string") : []
        const parseErrorsTotal = num(details ? details.parseErrorsTotal : undefined) ?? parseErrors.length
        const shown = result && !result.isError
        const blocks = [badgesBlock([
            lang && badge(lang, "accent"),
            g && badge(`glob=${g}`),
            sel && badge(`sel=${sel}`),
            skip !== null && skip > 0 && badge(`skip:${skip}`),
            shown && matchCount !== null && badge(`${matchCount} ${matchCount === 1 ? "match" : "matches"}`, matchCount === 0 ? "warn" : "ok"),
            shown && fileCount !== null && fileCount > 0 && badge(`${fileCount} ${fileCount === 1 ? "file" : "files"}`),
            shown && filesSearched !== null && badge(`searched ${filesSearched}`),
            shown && limitReached && badge("limit reached", "warn"),
        ])]
        if (patterns.length === 0) blocks.push({ b: "line", runs: [invalid("pat")] })
        else patterns.forEach((pat, i) => blocks.push(codeBlock(pat, lang ?? undefined, patterns.length > 1 ? `pattern ${i + 1}` : "pattern", 12)))
        const pairs = []
        if (paths.length > 0) {
            let runs = []
            paths.forEach((one, i) => {
                if (i > 0) runs.push(run(", "))
                runs = runs.concat(pathRuns(one))
            })
            pairs.push({ k: paths.length === 1 ? "path" : "paths", runs: runs })
        }
        if (scopePath) pairs.push({ k: "scope", runs: pathRuns(scopePath) })
        if (pairs.length > 0) blocks.push({ b: "kv", pairs: pairs })
        if (parseErrors.length > 0)
            blocks.push(outBlock(parseErrors.join("\n"), {
                maxLines: 6, title: parseErrorsTotal > parseErrors.length ? `parse issues (${parseErrorsTotal} total)` : "parse issues",
            }))
        blocks.push(resultText(result, { maxLines: 12 }))
        return blocks
    },
}

// —— tools/resolve.tsx (resolve, reject, propose) ——

const KIND_TRANSITION = { apply: "proposed → resolved", discard: "proposed → rejected", propose: "plan proposed" }
const KIND_TONE = { apply: "ok", discard: "warn", propose: "accent" }

function resolveCard(p) {
    const details = detailsRecord(p.result)
    const at = (key) => str(details ? details[key] : undefined) ?? str(p.args[key])
    const explicit = at("action")
    const kind = explicit === "apply" || explicit === "discard" ? explicit : p.name === "propose" ? "propose" : p.name === "reject" ? "discard" : "apply"
    return {
        kind: kind,
        tone: p.result && p.result.isError ? "err" : KIND_TONE[kind],
        reason: at("reason"),
        sourceToolName: at("sourceToolName"),
        label: at("label"),
        title: at("title"),
        planFilePath: at("planFilePath"),
        extra: isRecord(p.args.extra) ? p.args.extra : details && isRecord(details.extra) ? details.extra : null,
    }
}

const resolve = {
    summary: (p) => {
        const card = resolveCard(p)
        const trailing = card.kind === "propose" ? card.title : card.reason
        return [badge(card.kind, card.tone), run(" "), trailing ? run(truncate(normalizeWs(trailing), 100)) : null]
    },
    body: (p) => {
        const card = resolveCard(p)
        const extra = []
        if (card.extra) {
            for (const k in card.extra) {
                const v = card.extra[k]
                let text
                if (typeof v === "string") text = v
                else {
                    try {
                        text = JSON.stringify(v) ?? String(v)
                    } catch (error) {
                        text = String(v)
                    }
                }
                const shown = truncate(normalizeWs(text), 200)
                if (shown !== "") extra.push({ k: k, runs: [run(shown)] })
            }
        }
        return [
            badgesBlock([
                badge(KIND_TRANSITION[card.kind], card.tone),
                card.sourceToolName && badge(card.sourceToolName),
                card.label && badge(truncate(normalizeWs(card.label), 120)),
                card.kind === "propose" && card.title && badge(truncate(normalizeWs(card.title), 120)),
            ]),
            card.kind !== "propose" && card.reason ? note("", card.reason) : null,
            card.kind === "propose" && card.planFilePath ? { b: "kv", pairs: [{ k: "plan", runs: [run(card.planFilePath)] }] } : null,
            extra.length > 0 ? { b: "kv", pairs: extra } : null,
            resultText(p.result, { maxLines: 6 }),
        ]
    },
}

// —— tools/goal.tsx ——

function goalOf(details) {
    const g = details ? details.goal : undefined
    if (!isRecord(g)) return null
    const objective = str(g.objective)
    const status = str(g.status)
    if (objective === null || status === null) return null
    return { objective: objective, status: status, tokenBudget: num(g.tokenBudget), tokensUsed: num(g.tokensUsed), timeUsedSeconds: num(g.timeUsedSeconds) }
}

const describeOp = (op) => (op === "create" ? "set" : op === "get" ? "check" : op ?? "?")
const goalTone = (status) => (status === "complete" ? "ok" : status === "budget-limited" ? "warn" : status === "paused" || status === "dropped" ? "" : "accent")

function fmtNum(n) {
    if (n < 1000) return `${n}`
    const scaled = (v) => {
        const s = v < 10 ? v.toFixed(1) : `${Math.round(v)}`
        return s.endsWith(".0") ? s.slice(0, -2) : s
    }
    if (n < 1000000) return `${scaled(n / 1000)}K`
    if (n < 1000000000) return `${scaled(n / 1000000)}M`
    return `${scaled(n / 1000000000)}B`
}

function goalDuration(seconds) {
    const s = Math.max(0, Math.round(seconds))
    if (s < 60) return `${s}s`
    const m = Math.round(s / 60)
    if (m < 60) return `${m}m`
    const h = Math.round(m / 60)
    if (h < 48) return `${h}h`
    return `${Math.round(h / 24)}d`
}

function tokensLine(goal) {
    const used = fmtNum(goal.tokensUsed ?? 0)
    if (goal.tokenBudget === null) return `${used} tokens`
    const left = Math.max(0, goal.tokenBudget - (goal.tokensUsed ?? 0))
    return `${used} / ${fmtNum(goal.tokenBudget)} tokens (${fmtNum(left)} left)`
}

const goal = {
    summary: (p) => {
        const details = detailsRecord(p.result)
        const one = goalOf(details)
        const op = str(details ? details.op : undefined) ?? str(p.args.op)
        const objective = (one ? one.objective : null) ?? str(p.args.objective)
        const budget = num(p.args.token_budget)
        return [
            op === null && p.args.op !== undefined ? invalid("op") : run(describeOp(op)),
            one ? badge(one.status, goalTone(one.status)) : null,
            objective !== null && objective.trim() !== "" ? run(`“${truncate(normalizeWs(objective), 64)}”`, "muted") : null,
            budget !== null ? run(`budget ${fmtNum(budget)}`, "faint") : null,
        ]
    },
    body: (p) => {
        const details = detailsRecord(p.result)
        const one = goalOf(details)
        const op = str(details ? details.op : undefined) ?? str(p.args.op)
        const objective = (one ? one.objective : null) ?? str(p.args.objective)
        const budgetArg = num(p.args.token_budget)
        const report = str(details ? details.completionBudgetReport : undefined)
        const hasTokens = one !== null && (one.tokensUsed !== null || one.tokenBudget !== null)
        const pairs = [{ k: "op", runs: [run(describeOp(op))] }]
        if (one) pairs.push({ k: "status", runs: [badge(one.status, goalTone(one.status))] })
        if (objective !== null && objective.trim() !== "") pairs.push({ k: "objective", runs: [run(objective.trim())] })
        if (hasTokens && one) pairs.push({ k: "tokens", runs: [run(tokensLine(one))] })
        else if (budgetArg !== null) pairs.push({ k: "budget", runs: [run(`${fmtNum(budgetArg)} tokens`)] })
        if (one !== null && one.timeUsedSeconds !== null && one.timeUsedSeconds > 0) pairs.push({ k: "elapsed", runs: [run(goalDuration(one.timeUsedSeconds))] })
        return [
            { b: "kv", pairs: pairs },
            details !== null && one === null && !(p.result && p.result.isError) ? note("warn", "no active goal") : null,
            report !== null && report !== "" ? outBlock(report, { title: "Report", maxLines: 12 }) : null,
            one === null || (p.result && p.result.isError) ? resultText(p.result, { maxLines: 10 }) : null,
        ]
    },
}

// —— tools/web-search.tsx ——

/** An address's host without `www.` (the web's `new URL(url).hostname`); "" when it is not an address. */
function domainOf(url) {
    const found = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?(\[[^\]]*\]|[^/?#:]+)/i.exec(url)
    return found ? found[1].toLowerCase().replace(/^www\./, "") : ""
}

function formatAge(seconds) {
    const s = num(seconds)
    if (s === null || s < 0) return ""
    const m = Math.floor(s / 60)
    if (m < 60) return `${m}m ago`
    const h = Math.floor(m / 60)
    if (h < 24) return `${h}h ago`
    const d = Math.floor(h / 24)
    if (d < 365) return `${d}d ago`
    return `${Math.floor(d / 365)}y ago`
}

function sourceRow(source, index) {
    const url = str(source.url) ?? ""
    const title = (str(source.title) ?? "").trim() || url || "Untitled"
    const domain = url ? domainOf(url) : ""
    const age = formatAge(source.ageSeconds) || (str(source.publishedDate) ?? "")
    const runs = [url ? { t: title, s: "link", href: url } : run(title)]
    if (domain) runs.push(run(` (${domain})`, "faint"))
    if (age) runs.push(run(` · ${age}`, "muted"))
    return row([run(String(index + 1))], runs)
}

const webSearch = {
    summary: (p) => {
        const query = str(p.args.query)
        const recency = str(p.args.recency)
        return [query === null ? invalid("query") : run(truncate(normalizeWs(query), 80), "pattern"), recency ? badge(recency) : null]
    },
    body: (p) => {
        const query = str(p.args.query)
        const recency = str(p.args.recency)
        const limit = num(p.args.limit)
        const numResults = num(p.args.num_search_results)
        const details = detailsRecord(p.result)
        const response = details && isRecord(details.response) ? details.response : null
        const errorMsg = details ? str(details.error) : null
        const provider = response ? str(response.provider) : null
        const model = response ? str(response.model) : null
        const authMode = response ? str(response.authMode) : null
        const sources = response && Array.isArray(response.sources) ? response.sources.filter(isRecord) : []
        const failures = []
        if (details && Array.isArray(details.failures)) {
            for (const entry of details.failures) {
                if (!isRecord(entry)) continue
                const label = str(entry.label)
                const reason = str(entry.reason)
                if (label !== null && reason !== null) failures.push(`${label} failed: ${reason}`)
            }
        }
        let providerInfo = model && provider ? `${model} @ ${provider}` : (model ?? provider ?? "")
        if (providerInfo && authMode) providerInfo += ` (${authMode === "oauth" ? "OAuth" : authMode === "api_key" ? "API" : authMode})`
        const usage = response && isRecord(response.usage) ? response.usage : null
        const usageParts = []
        if (usage) {
            const inTok = num(usage.inputTokens)
            const outTok = num(usage.outputTokens)
            const totalTok = num(usage.totalTokens)
            const searchReqs = num(usage.searchRequests)
            if (inTok !== null) usageParts.push(`in ${inTok}`)
            if (outTok !== null) usageParts.push(`out ${outTok}`)
            if (totalTok !== null) usageParts.push(`total ${totalTok}`)
            if (searchReqs !== null) usageParts.push(`search ${searchReqs}`)
        }
        const pairs = []
        if (query !== null && query !== "") pairs.push({ k: "query", runs: [run(query)] })
        if (providerInfo) pairs.push({ k: "provider", runs: [run(providerInfo)] })
        if (usageParts.length > 0) pairs.push({ k: "usage", runs: [run(usageParts.join(" · "))] })
        return [
            badgesBlock([
                recency && `recency=${recency}`,
                limit !== null && `limit=${limit}`,
                numResults !== null && `results=${numResults}`,
                response && `${sources.length} source${sources.length === 1 ? "" : "s"}`,
            ]),
            pairs.length > 0 ? { b: "kv", pairs: pairs } : null,
            errorMsg && !resultTextOf(p.result) ? note("err", errorMsg) : null,
            resultText(p.result, { maxLines: 14, lang: "markdown" }),
        ].concat(sources.map(sourceRow), failures.map((line) => note("warn", line)))
    },
}

// —— tools/ast-edit.tsx ——

function astEditDetails(result) {
    const d = detailsRecord(result)
    if (!d) return null
    const fileReplacements = []
    if (Array.isArray(d.fileReplacements)) {
        for (const fr of d.fileReplacements) {
            if (!isRecord(fr)) continue
            const path = str(fr.path)
            if (path) fileReplacements.push({ path: path, count: num(fr.count) })
        }
    }
    const parseErrors = Array.isArray(d.parseErrors) ? d.parseErrors.filter((e) => typeof e === "string" && e !== "") : []
    return {
        totalReplacements: num(d.totalReplacements), filesTouched: num(d.filesTouched), filesSearched: num(d.filesSearched),
        limitReached: d.limitReached === true, scopePath: str(d.scopePath), fileReplacements: fileReplacements,
        parseErrors: parseErrors, parseErrorsTotal: num(d.parseErrorsTotal), displayContent: str(d.displayContent),
    }
}

const replacements = (n) => `${n} replacement${n === 1 ? "" : "s"}`

const astEdit = {
    summary: (p) => {
        const paths = Array.isArray(p.args.paths) ? p.args.paths.filter((x) => typeof x === "string" && x !== "") : []
        const opCount = Array.isArray(p.args.ops) ? p.args.ops.length : 0
        const details = astEditDetails(p.result)
        const total = details ? details.totalReplacements : null
        let runs = paths[0] ? pathRuns(paths[0]) : [invalid("paths")]
        if (paths.length > 1) runs.push(run(`+${paths.length - 1} more`, "faint"))
        runs.push(badge(`${opCount} op${opCount === 1 ? "" : "s"}`, "accent"))
        if (total != null) runs.push(badge(replacements(total), total > 0 ? "ok" : "warn"))
        if (details && details.limitReached) runs.push(badge("limit", "warn"))
        return runs
    },
    body: (p) => {
        const paths = Array.isArray(p.args.paths) ? p.args.paths.filter((x) => typeof x === "string" && x !== "") : []
        const ops = Array.isArray(p.args.ops) ? p.args.ops.filter(isRecord).map((op) => ({ pat: str(op.pat) ?? "", out: str(op.out) ?? "" })) : []
        const details = p.result && p.result.isError ? null : astEditDetails(p.result)
        const lang = paths[0] ? languageFromPath(paths[0]) : null
        const parseErrorsTotal = details ? (details.parseErrorsTotal ?? details.parseErrors.length) : 0
        const blocks = []
        if (paths.length > 1) for (const one of paths) blocks.push(row(null, pathRuns(one)))
        for (const op of ops) {
            blocks.push(op.pat ? codeBlock(op.pat, lang, "pattern", 10) : { b: "line", runs: [invalid("pattern")] })
            blocks.push(op.out ? codeBlock(op.out, lang, "replacement", 10) : { b: "line", runs: [run("deletion — matched code is removed", "muted")] })
        }
        if (details) {
            blocks.push(badgesBlock([
                details.totalReplacements != null && badge(replacements(details.totalReplacements), details.totalReplacements > 0 ? "ok" : "warn"),
                details.filesTouched != null && badge(`${details.filesTouched} file${details.filesTouched === 1 ? "" : "s"}`),
                details.filesSearched != null && badge(`searched ${details.filesSearched}`),
                details.scopePath && badge(`in ${shortenPath(details.scopePath)}`),
                details.limitReached && badge("limit reached", "warn"),
            ]))
            for (const fr of details.fileReplacements) blocks.push(row(fr.count != null ? [run(`×${fr.count}`)] : null, pathRuns(fr.path)))
            if (details.limitReached) blocks.push(note("warn", "limit reached; narrow path"))
            if (details.parseErrors.length > 0)
                blocks.push(outBlock(details.parseErrors.join("\n"), { maxLines: 6, title: `parse issues (${parseErrorsTotal})`, variant: "plain" }))
        }
        blocks.push(details && details.displayContent ? diffBlock(details.displayContent, 40) : resultText(p.result, { maxLines: 12 }))
        return blocks
    },
}

// —— tools/lsp.tsx ——

const DIAG = /^(.*):(\d+):(\d+)\s+\[(\w+)\]\s*(.*)$/
const LOC = /^(.+):(\d+):(\d+)$/
const LOCATION_ACTIONS = ["definition", "references", "type_definition", "implementation"]
const MAX_ROWS = 24

function parseDiagnostics(text) {
    const rows = []
    for (const raw of text.split("\n")) {
        const m = raw.trim().match(DIAG)
        if (m) rows.push({ file: m[1], line: m[2], col: m[3], severity: m[4].toLowerCase(), message: normalizeWs(m[5]) })
    }
    return rows
}

function parseLocations(text) {
    const rows = []
    for (const raw of text.split("\n")) {
        const m = raw.trim().match(LOC)
        if (m) rows.push({ file: m[1], line: m[2], col: m[3] })
    }
    return rows
}

const severityTone = (severity) => (severity === "error" ? "err" : severity === "warning" ? "warn" : severity === "info" ? "accent" : "")

/** `ArgKv`: none when the argument is absent, `[invalid …]` when it has the wrong type, none for an empty value. */
function argPair(pairs, k, raw, val) {
    if (raw === undefined) return
    if (val === null || val === undefined || val === false) pairs.push({ k: k, runs: [invalid(k)] })
    else if (val !== "") pairs.push({ k: k, runs: Array.isArray(val) ? val : [run(String(val))] })
}

const lsp = {
    summary: (p) => {
        const action = str(p.args.action)
        const file = str(p.args.file)
        const line = num(p.args.line)
        const symbol = str(p.args.symbol)
        const query = str(p.args.query)
        const newName = str(p.args.new_name)
        let runs = [badge(action ? action.replace(/_/g, " ") : "request", "accent")]
        if (file === "*") runs.push(badge("workspace"))
        if (file && file !== "*") runs = runs.concat(pathRuns(file, line))
        if (!file && line != null) runs.push(run(`line ${line}`, "faint"))
        if (symbol) runs.push(run(truncate(normalizeWs(symbol), 48), "pattern"))
        if (query) runs.push(run(truncate(normalizeWs(query), 48), "muted"))
        if (newName) runs.push(run(`→ ${truncate(normalizeWs(newName), 48)}`, "muted"))
        return runs
    },
    body: (p) => {
        const args = p.args
        const result = p.result
        const details = detailsRecord(result)
        const file = str(args.file)
        const line = num(args.line)
        const symbol = str(args.symbol)
        const query = str(args.query)
        const newName = str(args.new_name)
        const apply = typeof args.apply === "boolean" ? args.apply : null
        const timeout = num(args.timeout)
        const payload = str(args.payload)
        const serverName = details ? str(details.serverName) : null
        const action = str(args.action) ?? (details ? str(details.action) : null)
        const text = result && !result.isError ? resultTextOf(result) : ""
        const diags = text ? parseDiagnostics(text) : []
        const locs = diags.length === 0 && text && ((action != null && LOCATION_ACTIONS.includes(action)) || /\d+\s+reference\(s\)/.test(text))
            ? parseLocations(text) : []
        const pairs = []
        const actionArg = str(args.action)
        argPair(pairs, "action", args.action, actionArg === null ? null : actionArg.replace(/_/g, " "))
        argPair(pairs, "file", args.file, file === "*" ? [badge("workspace")] : file === null ? null : file === "" ? "" : pathRuns(file, line))
        if (!file) argPair(pairs, "line", args.line, line)
        argPair(pairs, "symbol", args.symbol, symbol === null ? null : truncate(normalizeWs(symbol), 120))
        argPair(pairs, "query", args.query, query === null ? null : truncate(normalizeWs(query), 120))
        argPair(pairs, "new name", args.new_name, newName === null ? null : truncate(normalizeWs(newName), 120))
        argPair(pairs, "apply", args.apply, apply == null ? null : apply ? "yes" : "no")
        argPair(pairs, "timeout", args.timeout, timeout != null && `${timeout}s`)
        if (args.payload !== undefined && payload == null) pairs.push({ k: "payload", runs: [invalid("payload")] })
        if (serverName) pairs.push({ k: "server", runs: [run(serverName)] })
        const blocks = [
            pairs.length > 0 ? { b: "kv", pairs: pairs } : null,
            payload ? outBlock(payload, { lang: "json", variant: "code", maxLines: 8, title: "payload" }) : null,
        ]
        if (diags.length > 0) {
            const errMatch = text.match(/(\d+)\s+error\(s\)/)
            const warnMatch = text.match(/(\d+)\s+warning\(s\)/)
            blocks.push(badgesBlock([
                errMatch && badge(`${errMatch[1]} error${errMatch[1] === "1" ? "" : "s"}`, "err"),
                warnMatch && badge(`${warnMatch[1]} warning${warnMatch[1] === "1" ? "" : "s"}`, "warn"),
            ]))
            for (const d of diags.slice(0, MAX_ROWS)) {
                const runs = pathRuns(d.file, null, null, `${d.line}:${d.col}`)
                if (d.message) runs.push(run(` ${truncate(d.message, 160)}`, "muted"))
                blocks.push(row([badge(d.severity, severityTone(d.severity))], runs))
            }
            if (diags.length > MAX_ROWS) blocks.push(row(null, [run(`… ${diags.length - MAX_ROWS} more`, "faint")]))
        } else if (locs.length > 0) {
            const refMatch = text.match(/(\d+)\s+reference\(s\)/)
            if (refMatch) blocks.push(badgesBlock([badge(`${refMatch[1]} reference${refMatch[1] === "1" ? "" : "s"}`, "accent")]))
            for (const l of locs.slice(0, MAX_ROWS)) blocks.push(row(null, pathRuns(l.file, null, null, `${l.line}:${l.col}`)))
            if (locs.length > MAX_ROWS) blocks.push(row(null, [run(`… ${locs.length - MAX_ROWS} more`, "faint")]))
        } else {
            blocks.push(resultText(result, { maxLines: 12 }))
        }
        return blocks
    },
}

/** `Kv`: a pair, left out when its value is empty text; a value is text or runs. */
function kvAdd(pairs, k, value) {
    if (value === null || value === undefined || value === "" || value === false) return
    pairs.push({ k: k, runs: Array.isArray(value) ? value : [run(String(value))] })
}

// —— tools/debug.tsx ——

function snapshotOf(result) {
    const rec = detailsRecord(result)
    if (!rec || !isRecord(rec.snapshot)) return null
    const snap = rec.snapshot
    const source = isRecord(snap.source) ? snap.source : null
    return {
        id: str(snap.id) ?? (num(snap.id) !== null ? String(snap.id) : null),
        adapter: str(snap.adapter), status: str(snap.status), program: str(snap.program), stopReason: str(snap.stopReason),
        frameName: str(snap.frameName), sourcePath: source ? str(source.path) : null, line: num(snap.line), column: num(snap.column),
        exitCode: num(snap.exitCode), needsConfigurationDone: snap.needsConfigurationDone === true,
    }
}

function debugAction(p) {
    const details = detailsRecord(p.result)
    const action = str(p.args.action) ?? str(details ? details.action : undefined)
    return action ? action.replace(/_/g, " ") : "request"
}

const DEBUG_ARGS = [["adapter", "adapter"], ["cwd", "cwd"], ["function", "function"], ["name", "name"], ["condition", "condition"],
    ["hit_condition", "hit condition"], ["context", "context"], ["frame_id", "frame id"], ["scope_id", "scope id"],
    ["variable_ref", "variable ref"], ["pid", "pid"], ["host", "host"], ["port", "port"], ["levels", "levels"],
    ["memory_reference", "memory ref"], ["instruction_reference", "instruction ref"], ["instruction_count", "instruction count"],
    ["instruction_offset", "instruction offset"], ["offset", "offset"], ["count", "count"], ["data", "data"], ["data_id", "data id"],
    ["access_type", "access"], ["command", "command"], ["resolve_symbols", "resolve symbols"], ["allow_partial", "allow partial"],
    ["start_module", "start module"], ["module_count", "module count"], ["timeout", "timeout"]]

const debug = {
    summary: (p) => {
        const args = p.args
        const program = str(args.program)
        const file = str(args.file)
        const line = num(args.line)
        const target = str(args.function) ?? str(args.expression) ?? str(args.command) ?? str(args.memory_reference)
            ?? str(args.instruction_reference) ?? str(args.data_id) ?? str(args.name)
        const runs = [badge(debugAction(p), "accent")]
        if (program !== null) return runs.concat(pathRuns(program))
        if (file !== null) return runs.concat(pathRuns(file, line ?? undefined))
        if (target !== null) runs.push(run(truncate(normalizeWs(target), 80)))
        return runs
    },
    body: (p) => {
        const args = p.args
        const program = str(args.program)
        const file = str(args.file)
        const line = num(args.line)
        const expression = str(args.expression)
        const programArgs = Array.isArray(args.args) ? args.args.filter((a) => typeof a === "string") : []
        const pairs = []
        if (program !== null) kvAdd(pairs, "program", pathRuns(program))
        if (programArgs.length > 0) kvAdd(pairs, "args", truncate(programArgs.join(" "), 160))
        if (file !== null) kvAdd(pairs, "file", pathRuns(file, line ?? undefined))
        else if (line !== null) kvAdd(pairs, "line", line)
        for (const field of DEBUG_ARGS) {
            const value = args[field[0]]
            if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") continue
            kvAdd(pairs, field[1], truncate(display(value), 120))
        }
        let customArgsJson = ""
        if (isRecord(args.arguments)) {
            try {
                customArgsJson = JSON.stringify(args.arguments, null, 2) ?? ""
            } catch (error) {
                customArgsJson = ""
            }
        }
        const snapshot = snapshotOf(p.result)
        const snap = []
        if (snapshot) {
            if (snapshot.id !== null) kvAdd(snap, "session", snapshot.id)
            if (snapshot.adapter !== null) kvAdd(snap, "adapter", snapshot.adapter)
            if (snapshot.status !== null) kvAdd(snap, "status", snapshot.status === "" ? [] : [badge(snapshot.status, snapshot.status === "exited" ? "warn" : "ok")])
            if (snapshot.program !== null) kvAdd(snap, "program", pathRuns(snapshot.program))
            if (snapshot.stopReason !== null) kvAdd(snap, "stop reason", snapshot.stopReason)
            if (snapshot.frameName !== null) kvAdd(snap, "frame", snapshot.frameName)
            if (snapshot.sourcePath !== null && snapshot.line !== null)
                kvAdd(snap, "location", pathRuns(snapshot.sourcePath, null, null, snapshot.column !== null ? `${snapshot.line}:${snapshot.column}` : String(snapshot.line)))
            if (snapshot.exitCode !== null) kvAdd(snap, "exit code", snapshot.exitCode)
            if (snapshot.needsConfigurationDone) kvAdd(snap, "configuration", "pending configurationDone — set breakpoints, then continue")
        }
        return [
            pairs.length > 0 ? { b: "kv", pairs: pairs } : null,
            expression !== null ? codeBlock(expression, null, "expression", 8) : null,
            customArgsJson ? codeBlock(customArgsJson, "json", "arguments", 10) : null,
            snap.length > 0 ? { b: "kv", pairs: snap } : null,
            resultText(p.result, { maxLines: 10 }),
        ]
    },
}

// —— tools/github.tsx ——

const GH_SUCCESS = ["success", "neutral", "skipped"]
const GH_FAILURE = ["failure", "timed_out", "cancelled", "action_required", "startup_failure"]

function issueId(value) {
    const trimmed = value.trim()
    if (!trimmed) return null
    if (/^\d+$/.test(trimmed)) return `#${trimmed}`
    const match = trimmed.match(/\/(?:issues|pull)\/(\d+)/)
    if (match) return `#${match[1]}`
    return truncate(trimmed, 40)
}

function formatPr(pr) {
    if (typeof pr === "string") return issueId(pr)
    if (!Array.isArray(pr)) return null
    const parts = []
    for (const item of pr) {
        if (typeof item !== "string") continue
        const id = issueId(item)
        if (id) parts.push(id)
    }
    if (parts.length === 0) return null
    if (parts.length > 3) return `${parts.slice(0, 3).join(", ")}, +${parts.length - 3} more`
    return parts.join(", ")
}

const shortSha = (sha) => (/^[0-9a-f]{12,}$/i.test(sha) ? sha.slice(0, 7) : sha)

function salient(args) {
    const op = str(args.op) ?? ""
    const repo = str(args.repo)
    if (op.startsWith("search_")) {
        const query = str(args.query)
        return [query ? run(truncate(normalizeWs(query), 60), "pattern") : null, repo ? run(repo, "muted") : null]
    }
    if (op === "pr_checkout" || op === "pr_push") {
        const target = formatPr(args.pr) ?? str(args.branch)
        return [target ? run(target) : null, repo ? run(repo, "muted") : null]
    }
    if (op === "pr_create") {
        const title = str(args.title)
        if (title) return [run(truncate(normalizeWs(title), 60))]
        return args.fill === true ? [run("fill from commits", "muted")] : []
    }
    if (op === "run_watch") {
        const one = str(args.run)
        if (one) return [run(`run ${truncate(one, 50)}`)]
        return [run(`${str(args.branch) ?? "HEAD"} workflow runs`, "muted")]
    }
    const branch = str(args.branch)
    return [repo ? run(repo) : null, branch ? run(branch, "muted") : null]
}

function ghArgValue(value) {
    if (typeof value === "string") return value
    if (typeof value === "number" || typeof value === "boolean") return String(value)
    if (Array.isArray(value)) return value.filter((item) => typeof item === "string" || typeof item === "number").map(String).join(", ")
    return [invalid()]
}

function jobMark(job) {
    const conclusion = str(job.conclusion)
    const status = str(job.status)
    if (conclusion && GH_SUCCESS.includes(conclusion)) return run("✓", "ok")
    if (conclusion && GH_FAILURE.includes(conclusion)) return run("✕", "err")
    if (status === "in_progress") return run("●", "warn")
    return run("○", "faint")
}

function runBlocks(ghRun) {
    const label = str(ghRun.workflowName) ?? str(ghRun.displayTitle) ?? "GitHub Actions"
    const meta = []
    const branch = str(ghRun.branch)
    const sha = str(ghRun.headSha)
    if (branch) meta.push(branch)
    else if (sha) meta.push(shortSha(sha))
    const id = num(ghRun.id)
    if (id !== null) meta.push(`#${id}`)
    const conclusion = str(ghRun.conclusion)
    const status = str(ghRun.status)
    const tone = conclusion && GH_SUCCESS.includes(conclusion) ? "ok" : conclusion && GH_FAILURE.includes(conclusion) ? "err" : status === "in_progress" ? "warn" : ""
    const jobs = Array.isArray(ghRun.jobs) ? ghRun.jobs : []
    const head = [run(label), run(" "), run(meta.join("  "), "muted"), run(" ")]
    if (conclusion || status) head.push(badge(conclusion ?? status, tone))
    const blocks = [row(null, head)]
    if (jobs.length === 0) blocks.push(row(null, [run("waiting for workflow jobs…", "faint")]))
    for (const job of jobs) {
        if (!isRecord(job)) continue
        const duration = num(job.durationSeconds)
        const runs = [jobMark(job), run(" "), run(str(job.name) ?? "job")]
        if (duration !== null) runs.push(run(` ${duration}s`, "faint"))
        blocks.push(row(null, runs))
    }
    return blocks
}

function watchBlocks(watch) {
    const repo = str(watch.repo) ?? ""
    const watching = str(watch.state) === "watching"
    const one = isRecord(watch.run) ? watch.run : null
    const runId = one ? num(one.id) : null
    let header
    if (str(watch.mode) === "run" && runId !== null) {
        header = `${watching ? "watching " : ""}run #${runId} on ${repo}`
    } else {
        const sha = str(watch.headSha)
        const target = sha ? shortSha(sha) : "this commit"
        header = watching ? `watching ${target} on ${repo}` : `workflow runs for ${target} on ${repo}`
    }
    const watchNote = str(watch.note)
    const runs = one ? [one] : Array.isArray(watch.runs) ? watch.runs.filter(isRecord) : []
    let blocks = [{ b: "line", runs: [run(header, "muted")] }]
    if (watchNote) blocks.push({ b: "faint", text: watchNote })
    if (runs.length === 0) blocks.push({ b: "faint", text: "waiting for workflow runs…" })
    for (const item of runs) blocks = blocks.concat(runBlocks(item))
    for (const entry of Array.isArray(watch.failedLogs) ? watch.failedLogs : []) {
        if (!isRecord(entry)) continue
        const failedRunId = num(entry.runId)
        const title = `${str(entry.jobName) ?? "job"} — ${str(entry.workflowName) ?? "run"}${failedRunId !== null ? ` #${failedRunId}` : ""}`
        const tail = str(entry.tail)
        blocks.push(!tail || entry.available === false ? note("warn", `${title}: log tail unavailable`) : outBlock(tail, { maxLines: 12, error: true, title: title }))
    }
    return blocks
}

const GH_DETAIL_KEYS = ["repo", "branch", "worktreePath", "remote", "remoteBranch", "headSha", "runId", "status", "conclusion"]

function ghDetailsPairs(details) {
    const pairs = []
    for (const key of GH_DETAIL_KEYS) {
        const value = details[key]
        if (typeof value === "number") kvAdd(pairs, key, String(value))
        else if (typeof value === "string" && value) kvAdd(pairs, key, key === "worktreePath" ? shortenPath(value) : key === "headSha" ? shortSha(value) : value)
    }
    if (Array.isArray(details.runIds)) {
        const ids = details.runIds.filter((id) => typeof id === "number").map((id) => `#${id}`)
        if (ids.length > 0) kvAdd(pairs, "runs", ids.join(", "))
    }
    if (Array.isArray(details.failedJobs)) {
        const jobs = details.failedJobs.filter((one) => typeof one === "string")
        if (jobs.length > 0) kvAdd(pairs, "failedJobs", [run(jobs.join(", "), "err")])
    }
    return pairs
}

const github = {
    summary: (p) => {
        const op = str(p.args.op)
        return [op ? badge(op, "accent") : badge("no op", "warn"), run(" ")].concat(salient(p.args))
    },
    body: (p) => {
        const details = detailsRecord(p.result)
        const watch = details && isRecord(details.watch) ? details.watch : null
        const checkouts = details && Array.isArray(details.checkouts) ? details.checkouts : null
        const bodyText = str(p.args.body)
        const pairs = []
        for (const key in p.args) {
            if (key === "op" || key === "body") continue
            const value = p.args[key]
            if (value === undefined || value === null) continue
            kvAdd(pairs, key, ghArgValue(value))
        }
        let blocks = [pairs.length > 0 ? { b: "kv", pairs: pairs } : null]
        if (bodyText) blocks.push(outBlock(bodyText, { maxLines: 8, title: "body" }))
        if (watch) blocks = blocks.concat(watchBlocks(watch))
        if (checkouts && checkouts.length > 0) {
            for (const entry of checkouts) {
                if (!isRecord(entry)) continue
                const prNumber = num(entry.prNumber)
                const worktree = str(entry.worktreePath)
                const runs = [run(str(entry.branch) ?? "")]
                if (worktree) runs.push(run(` ${shortenPath(worktree)}`, "muted"))
                if (entry.reused === true) runs.push(badge("reused"))
                blocks.push(row([run(prNumber !== null ? `#${prNumber}` : "PR")], runs))
            }
        }
        if (details && !watch) {
            const detailPairs = ghDetailsPairs(details)
            if (detailPairs.length > 0) blocks.push({ b: "kv", pairs: detailPairs })
        }
        blocks.push(resultText(p.result, { maxLines: 12, lang: "markdown" }))
        return blocks
    },
}

// —— tools/eval.tsx (eval, js, python, notebook) ——

const HLJS_LANG = { py: "python", js: "javascript", ts: "typescript", rb: "ruby", jl: "julia" }

function evalLangAlias(token) {
    const t = (token ?? "").toUpperCase()
    if (t === "PY" || t === "PYTHON" || t === "IPY" || t === "IPYTHON") return "py"
    if (t === "JS" || t === "JAVASCRIPT") return "js"
    if (t === "TS" || t === "TYPESCRIPT") return "ts"
    if (t === "RB" || t === "RUBY") return "rb"
    if (t === "JL" || t === "JULIA") return "jl"
    return null
}

function tokenizeCellAttrs(input) {
    const tokens = []
    let i = 0
    while (i < input.length) {
        while (i < input.length && /\s/.test(input[i])) i++
        if (i >= input.length) break
        let tok = ""
        while (i < input.length && !/\s/.test(input[i])) {
            const ch = input[i]
            if (ch === '"' || ch === "'") {
                tok += ch
                i++
                while (i < input.length && input[i] !== ch) {
                    tok += input[i]
                    i++
                }
                if (i < input.length) {
                    tok += input[i]
                    i++
                }
            } else {
                tok += ch
                i++
            }
        }
        tokens.push(tok)
    }
    return tokens
}

function trimCode(codeLines) {
    while (codeLines.length > 0 && codeLines[codeLines.length - 1].trim() === "") codeLines.pop()
    return codeLines.join("\n")
}

function parseEvalCellsCell(text) {
    const CELL = /^\*{2,}\s*Cell\b\s*(.*)$/i
    const END = /^\*{2,}\s*End\b.*$/i
    const ATTR = /^([a-zA-Z][\w-]*)(?::(?:"([^"]*)"|'([^']*)'|(.*)))?$/
    const DUR = /^\d+(?:ms|s|m)?$/
    const ID_KEYS = ["id", "title", "name", "cell", "file", "label"]
    const T_KEYS = ["t", "timeout", "duration", "time"]
    const RST_KEYS = ["rst", "reset"]
    const lines = text.split("\n")
    if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop()
    const cells = []
    let i = 0
    while (i < lines.length && lines[i].trim() === "") i++
    while (i < lines.length) {
        const m = CELL.exec(lines[i])
        if (!m) {
            i++
            continue
        }
        let lang = null
        let title = ""
        const attrs = []
        let bareReset = false
        const titleParts = []
        for (const tok of tokenizeCellAttrs(m[1] ?? "")) {
            if (RST_KEYS.includes(tok.toLowerCase())) {
                bareReset = true
                continue
            }
            const am = ATTR.exec(tok)
            if (am && tok.includes(":")) {
                const key = am[1].toLowerCase()
                const value = am[2] ?? am[3] ?? am[4] ?? ""
                const lc = evalLangAlias(key)
                if (lc) {
                    if (!lang) lang = lc
                    if (!title && value) title = value
                    continue
                }
                if (ID_KEYS.includes(key)) {
                    if (!title) title = value
                    continue
                }
                if (T_KEYS.includes(key)) {
                    attrs.push(`t=${value}`)
                    continue
                }
                if (RST_KEYS.includes(key)) attrs.push("rst")
                continue
            }
            const lc = evalLangAlias(tok)
            if (lc && !lang) {
                lang = lc
                continue
            }
            if (DUR.test(tok)) {
                attrs.push(`t=${tok}`)
                continue
            }
            titleParts.push(tok)
        }
        if (!title && titleParts.length > 0) title = titleParts.join(" ")
        if (bareReset) attrs.push("rst")
        i++
        const codeLines = []
        while (i < lines.length) {
            if (END.test(lines[i])) {
                i++
                break
            }
            if (CELL.test(lines[i])) break
            codeLines.push(lines[i])
            i++
        }
        cells.push({ lang: lang ?? "py", title: title, attrs: attrs, code: trimCode(codeLines) })
        while (i < lines.length && lines[i].trim() === "") i++
    }
    return cells
}

function parseEvalCellsBegin(text) {
    const BEGIN = /^\*{2,}\s*Begin\b\s*(\S+)?\s*$/i
    const END = /^\*{2,}\s*End\b.*$/i
    const TITLE = /^\*{2,}\s*Title\s*:\s*(.+?)\s*$/i
    const TIMEOUT = /^\*{2,}\s*Timeout\s*:\s*(\S+)\s*$/i
    const RESET = /^\*{2,}\s*Reset\s*$/i
    const lines = text.split("\n")
    if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop()
    const cells = []
    let i = 0
    while (i < lines.length && lines[i].trim() === "") i++
    while (i < lines.length) {
        const beginMatch = BEGIN.exec(lines[i])
        if (!beginMatch) {
            i++
            continue
        }
        const lang = evalLangAlias(beginMatch[1]) ?? "py"
        i++
        let title = ""
        const attrs = []
        while (i < lines.length) {
            const tm = TITLE.exec(lines[i])
            if (tm) {
                if (!title) title = tm[1]
                i++
                continue
            }
            const to = TIMEOUT.exec(lines[i])
            if (to) {
                attrs.push(`t=${to[1]}`)
                i++
                continue
            }
            if (RESET.test(lines[i])) {
                attrs.push("rst")
                i++
                continue
            }
            break
        }
        const codeLines = []
        while (i < lines.length) {
            if (END.test(lines[i])) {
                i++
                break
            }
            if (BEGIN.test(lines[i])) break
            codeLines.push(lines[i])
            i++
        }
        cells.push({ lang: lang, title: title, attrs: attrs, code: trimCode(codeLines) })
        while (i < lines.length && lines[i].trim() === "") i++
    }
    return cells
}

function parseEvalCellsLegacy(input) {
    const HEADER = /^={5,}\s*(.*?)\s*={5,}\s*$/
    const cells = []
    let inheritedLang = "py"
    let current = null
    for (const line of input.split("\n")) {
        const m = HEADER.exec(line)
        if (m) {
            if (current) cells.push(current)
            const info = m[1] ?? ""
            let lang = inheritedLang
            let title = ""
            const langMatch = info.match(/^(py|js|ts|rb|jl)(?::"([^"]*)")?/)
            if (langMatch) {
                lang = langMatch[1]
                if (langMatch[2]) title = langMatch[2]
            }
            if (!title) {
                const idMatch = info.match(/id:"([^"]*)"/)
                if (idMatch) title = idMatch[1]
            }
            inheritedLang = lang
            const attrs = []
            const tMatch = info.match(/(?:^|\s)t:(\S+)/)
            if (tMatch) attrs.push(`t=${tMatch[1]}`)
            if (/(?:^|\s)rst(?:\s|$)/.test(info)) attrs.push("rst")
            current = { lang: lang, title: title, attrs: attrs, code: "" }
        } else {
            if (!current) current = { lang: inheritedLang, title: "", attrs: [], code: "" }
            current.code += (current.code ? "\n" : "") + line
        }
    }
    if (current) cells.push(current)
    return cells.map((c) => ({ lang: c.lang, title: c.title, attrs: c.attrs, code: c.code.replace(/\s+$/, "") }))
}

function parseEvalCells(input) {
    if (/^\*{2,}\s*Cell\b/im.test(input)) return parseEvalCellsCell(input)
    if (/^\*{2,}\s*Begin\b/im.test(input)) return parseEvalCellsBegin(input)
    return parseEvalCellsLegacy(input)
}

function cellsFromArgs(args, name) {
    if (Array.isArray(args.cells)) {
        return args.cells.filter(isRecord).map((item) => {
            const attrs = []
            const timeout = num(item.timeout)
            if (timeout !== null) attrs.push(`t=${timeout}s`)
            if (item.reset === true) attrs.push("rst")
            return { lang: evalLangAlias(str(item.language) ?? undefined) ?? "py", title: str(item.title) ?? "", attrs: attrs, code: str(item.code) ?? "" }
        })
    }
    const input = str(args.input)
    if (input !== null) return parseEvalCells(input).filter((c) => c.code !== "" || c.title !== "")
    const code = str(args.code)
    if (code !== null) {
        const attrs = []
        const timeout = num(args.timeout)
        if (timeout !== null) attrs.push(`t=${timeout}s`)
        if (args.reset === true) attrs.push("rst")
        const lang = evalLangAlias(str(args.language) ?? undefined) ?? (name === "js" ? "js" : "py")
        return [{ lang: lang, title: str(args.title) ?? "", attrs: attrs, code: code }]
    }
    return []
}

/** One of the tool's pretty views of a cell's printed output (`EvalView`): a table, JSON, Markdown. */
function evalViewOf(raw) {
    if (!isRecord(raw)) return null
    if (raw.kind === "table") {
        if (!Array.isArray(raw.columns) || !Array.isArray(raw.rows)) return null
        const columns = []
        for (const col of raw.columns) {
            if (!isRecord(col) || typeof col.head !== "string") return null
            columns.push({ head: col.head, numeric: col.numeric === true })
        }
        const rows = []
        for (const one of raw.rows) {
            if (!Array.isArray(one)) return null
            rows.push(one.map((cell) => (typeof cell === "string" ? cell : String(cell))))
        }
        return { kind: "table", columns: columns, rows: rows }
    }
    if (raw.kind === "json") return "value" in raw ? { kind: "json", value: raw.value } : null
    if (raw.kind === "markdown") return typeof raw.text === "string" ? { kind: "markdown", text: raw.text } : null
    return null
}

function evalViewsOf(raw) {
    if (!Array.isArray(raw)) return []
    const out = []
    for (const item of raw) {
        if (!isRecord(item) || typeof item.text !== "string") continue
        const view = evalViewOf(item.view)
        if (view) out.push({ text: item.text, view: view })
    }
    return out
}

/** pi-tui's `splitEvalOutput`: the views in order through a moving cursor, the text between them as parts. */
function splitEvalOutput(output, views) {
    const parts = []
    const pushText = (chunk, trimStart, trimEnd) => {
        let text = chunk
        if (trimStart) text = text.replace(/^\n+/, "")
        if (trimEnd) text = text.replace(/\n+$/, "")
        if (text.trim().length > 0) parts.push({ kind: "text", text: text })
    }
    let cursor = 0
    for (const entry of views) {
        if (!entry.text) continue
        const at = output.indexOf(entry.text, cursor)
        if (at < 0) continue
        pushText(output.slice(cursor, at), cursor > 0, true)
        parts.push({ kind: "view", view: entry.view })
        cursor = at + entry.text.length
    }
    pushText(output.slice(cursor), cursor > 0, cursor > 0)
    return parts
}

function viewBlock(view) {
    if (view.kind === "table") return { b: "table", columns: view.columns, rows: view.rows }
    if (view.kind === "json") {
        let text
        try {
            text = JSON.stringify(view.value, null, 2) ?? String(view.value)
        } catch (error) {
            text = String(view.value)
        }
        return outBlock(text, { lang: "json", variant: "code", maxLines: 12 })
    }
    return { b: "markdown", text: view.text }
}

function detailCellsOf(details) {
    const raw = details ? details.cells : undefined
    if (!Array.isArray(raw)) return []
    const out = []
    raw.forEach((item, i) => {
        if (!isRecord(item)) return
        const language = str(item.language)
        out.push({
            index: num(item.index) ?? i, title: str(item.title) ?? "", code: str(item.code) ?? "",
            lang: language !== null ? (evalLangAlias(language) ?? "py") : null, output: str(item.output) ?? "",
            status: str(item.status) ?? "", durationMs: num(item.durationMs), exitCode: num(item.exitCode), views: evalViewsOf(item.views),
        })
    })
    return out
}

function renderCells(args, name, detailCells) {
    const cells = cellsFromArgs(args, name)
    if (cells.length > 0) return cells
    return detailCells.map((c) => ({ lang: c.lang ?? "py", title: c.title, attrs: [], code: c.code }))
}

const evalTool = {
    summary: (p) => {
        const cells = renderCells(p.args, p.name, detailCellsOf(detailsRecord(p.result)))
        if (cells.length === 0) return [run(argsDigest(p.args), "muted")]
        const first = cells[0]
        const label = first.title || normalizeWs(first.code.split("\n").find((l) => l.trim() !== "") ?? "")
        const langs = []
        for (const c of cells) if (!langs.includes(c.lang)) langs.push(c.lang)
        return [label ? run(truncate(label, 72)) : null].concat(present([cells.length > 1 ? `${cells.length} cells` : null].concat(langs)).map((t) => badge(t)))
    },
    body: (p) => {
        const details = detailsRecord(p.result)
        const detailCells = detailCellsOf(details)
        const cells = renderCells(p.args, p.name, detailCells)
        if (cells.length === 0) {
            const badArgs = !Array.isArray(p.args.cells) && str(p.args.input) === null && str(p.args.code) === null
            return [badArgs ? { b: "line", runs: [invalid("cells")] } : null, resultImages(p.result), resultText(p.result, { maxLines: 12 })]
        }
        const blocks = []
        cells.forEach((cell, i) => {
            const dc = detailCells.find((c) => c.index === i) ?? detailCells[i]
            const titleParts = []
            if (cell.title) titleParts.push(cell.title)
            titleParts.push(cell.lang)
            for (const attr of cell.attrs) titleParts.push(attr)
            if (dc) {
                if (dc.durationMs !== null) titleParts.push(dc.durationMs < 1000 ? `${Math.round(dc.durationMs)}ms` : `${(dc.durationMs / 1000).toFixed(1)}s`)
                if (dc.status === "error") titleParts.push(dc.exitCode !== null ? `error (exit ${dc.exitCode})` : "error")
            }
            const lang = Object.prototype.hasOwnProperty.call(HLJS_LANG, cell.lang) ? HLJS_LANG[cell.lang] : null
            blocks.push(codeBlock(cell.code, lang, titleParts.join(" · ")))
            if (dc && dc.output !== "") {
                for (const part of splitEvalOutput(dc.output, dc.views))
                    blocks.push(part.kind === "text" ? outBlock(part.text, { maxLines: 12, error: dc.status === "error" }) : viewBlock(part.view))
            }
        })
        const notice = str(details ? details.notice : undefined)
        if (notice) blocks.push(note("", notice))
        blocks.push(resultImages(p.result))
        if (detailCells.length === 0) blocks.push(resultText(p.result, { maxLines: 12 }))
        return blocks
    },
}

// —— registry.ts ——

// Every name the web's registry has; any other tool is drawn by `generic`.
const RENDERERS = {
    ask: ask, ast_edit: astEdit, ast_grep: astGrep, bash: bash, browser: browser, puppeteer: browser, debug: debug,
    edit: edit, apply_patch: edit, eval: evalTool, js: evalTool, python: evalTool, notebook: evalTool, fetch: fetchTool,
    glob: glob, find: glob, generate_image: generateImage, github: github, goal: goal, wait: waitTool, lsp: lsp,
    recall: recall, reflect: reflect, retain: retain, read: read, report_tool_issue: reportToolIssue, resolve: resolve,
    reject: resolve, propose: resolve, grep: grep, search: grep, task: task, todo: todo, web_search: webSearch,
    write: write, yield: yieldTool,
}

export function rendererOf(name) {
    return Object.prototype.hasOwnProperty.call(RENDERERS, name) ? RENDERERS[name] : generic
}

/** The model's intent as the card labels it: the words before the first ": " (pi-wire's `toolIntentLabel`). */
export function intentLabel(intent) {
    const separator = intent.search(/:(?=\s|$)/)
    return separator > 0 ? intent.slice(0, separator).trim() || intent : intent
}

/** A `write` to `xd://<tool>`, as chats from before omp 19.1 hold them: its card is the inner tool's. */
function xdevOf(call) {
    const result = call.result
    if (call.name !== "write" || !result || result.isError === true || !isRecord(result.details)) return null
    const xdev = result.details.xdev
    if (!isRecord(xdev) || xdev.mode !== "execute" || typeof xdev.tool !== "string") return null
    return { tool: xdev.tool, args: isRecord(xdev.args) ? xdev.args : {}, inner: xdev.inner }
}

/**
 * The tool commands a `bash` result ran (`details.toolCommands`), in order, each as a card's call (`call`) or a
 * `--help` line (`help`). Their ids follow the bash call's, so each opens on its own.
 */
function commandsOf(call) {
    const result = call.result
    if (call.name !== "bash" || !result || !isRecord(result.details) || !Array.isArray(result.details.toolCommands)) return []
    const commands = []
    result.details.toolCommands.forEach((item, index) => {
        if (!isRecord(item) || typeof item.tool !== "string" || typeof item.exitCode !== "number") return
        if (item.mode === "help") commands.push({ help: `${item.tool} --help` })
        else if (item.mode === "execute")
            commands.push({
                call: {
                    id: `${call.id}#${index}`, name: item.tool, args: isRecord(item.args) ? item.args : {}, intent: null,
                    state: item.exitCode !== 0 ? "failed" : "done",
                    result: { content: [], details: item.inner, isError: item.exitCode !== 0 },
                },
            })
    })
    return commands
}

/**
 * A call's card: its status, tool, the intent's label, summary and body (blocks without the empty ones), the tool
 * commands it ran, and while it runs what it printed so far (`partial`, its last 2048 characters).
 */
export function viewOf(call) {
    const xdev = xdevOf(call)
    const name = xdev ? xdev.tool : call.name
    const raw = call.result ?? undefined
    const result = xdev ? { content: raw.content, details: xdev.inner, isError: raw.isError } : raw
    const args = xdev ? xdev.args : isRecord(call.args) ? call.args : {}
    const props = { name: name, args: args, result: result, running: call.state === "running" }
    const renderer = rendererOf(name)
    const status = call.state === "running" ? "run" : raw && raw.isError === true ? "err" : raw ? "ok" : "pending"
    const partial = call.state === "running" && !raw && call.partial ? stripAnsi(replaceTabs(call.partial)) : ""
    return {
        status: status,
        name: xdev ? `xd://${name}` : name,
        label: call.intent ? intentLabel(call.intent) : "",
        summary: present(renderer.summary(props)),
        body: renderer.body ? present(renderer.body(props)) : [],
        commands: commandsOf(call),
        partial: partial.length > 2048 ? `…${partial.slice(-2048)}` : partial,
    }
}

/** Tools by how many calls each made, most first, ties in the order first seen: "read 3 · bash" (chat/rows.ts). */
export function countsByTool(names) {
    const counts = []
    for (const name of names) {
        const known = counts.find((entry) => entry.name === name)
        if (known) known.count++
        else counts.push({ name: name, count: 1, at: counts.length })
    }
    return counts
        .sort((a, b) => b.count - a.count || a.at - b.at)
        .map((entry) => (entry.count === 1 ? entry.name : `${entry.name} ${entry.count}`))
        .join(" · ")
}

/**
 * A group's head (chat/ToolGroup.tsx): its status, "N tool calls", and its words: its title (the last lead-in), else the
 * call running now (its intent, else its tool and summary), else its calls counted by tool; then how many failed.
 */
export function groupHead(row) {
    const calls = (row.items ?? []).filter((item) => item.kind === "call").map((item) => item.call)
    const running = calls.filter((call) => call.state === "running")
    const failed = calls.filter((call) => call.state === "failed").length
    const now = running.length > 0 ? running[running.length - 1] : undefined
    let words
    if (row.title !== null && row.title !== undefined) {
        words = [run(row.title, "title")]
    } else if (now !== undefined) {
        const intent = (now.intent ?? "").trim()
        words = intent
            ? [run(intent)]
            : [run(`${now.name} `)].concat(present(rendererOf(now.name).summary({ name: now.name, args: isRecord(now.args) ? now.args : {}, running: true })))
    } else {
        words = [run(countsByTool(calls.map((call) => call.name)))]
    }
    if (failed > 0) words.push(run(` · ${failed} failed`, "err"))
    return {
        status: now !== undefined || row.busy === true ? "run" : failed > 0 ? "err" : "ok",
        name: `${calls.length} tool calls`,
        words: words,
        failed: failed,
    }
}

// highlight.js's names (`languageFromPath`, renderers' `lang`) as KDE syntax highlighting's definitions.
const SYNTAX = {
    typescript: "TypeScript", javascript: "JavaScript", python: "Python", ruby: "Ruby", rust: "Rust", go: "Go",
    java: "Java", kotlin: "Kotlin", swift: "Swift", c: "C", cpp: "C++", csharp: "C#", php: "PHP/PHP", bash: "Bash",
    sql: "SQL", html: "HTML", css: "CSS", scss: "SCSS", less: "LESS", json: "JSON", yaml: "YAML", ini: "INI Files",
    xml: "XML", markdown: "Markdown", dockerfile: "Dockerfile", lua: "Lua", zig: "Zig", diff: "Diff", julia: "Julia",
}

/** The highlighter's definition for a renderer's language, "" for none. */
export function syntaxName(lang) {
    return lang && Object.prototype.hasOwnProperty.call(SYNTAX, lang) ? SYNTAX[lang] : ""
}

const escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/** A command line's text (`tv-cmd-text`) as rich text: its environment in `faint`, a wrong argument in `err`, its
 * spaces and lines kept. */
export function cmdHtml(block, faint, err) {
    const env = block.env ? `<span style="color:${faint}">${escapeHtml(block.env)}</span>` : ""
    const command = block.runs
        .map((one) => (one.s === "err" ? `<span style="color:${err}">${escapeHtml(one.t)}</span>` : escapeHtml(one.t)))
        .join("")
    return `<div style="white-space:pre-wrap">${env}${command}</div>`
}

// —— What a reader sees, for the tests ——

const runsText = (runs) => (runs ?? []).map((one) => one.t).join("")

/** The visible text of a summary's runs, or of a body's blocks, in the order the web's markup has it. */
export function textOf(parts) {
    let text = ""
    for (const part of parts) {
        if (part.b === undefined) {
            text += part.t
            continue
        }
        switch (part.b) {
            case "cmd":
                text += `$${part.env}${runsText(part.runs)}`
                break
            case "line":
                text += runsText(part.runs)
                break
            case "badges":
                text += runsText(part.items)
                break
            case "kv":
                for (const pair of part.pairs) text += pair.k + runsText(pair.runs)
                break
            case "out":
                text += part.title + part.shown + (part.more > 0 ? `⋯ ${part.more} more lines` : "")
                break
            case "note":
                text += runsText(part.runs)
                break
            case "row":
                text += runsText(part.key) + runsText(part.runs)
                break
            case "diff":
                text += part.rows.map((one) => one.text).join("") + (part.more > 0 ? `⋯ ${part.more} more lines` : "")
                break
            case "todo":
                for (const item of part.items) text += item.phase !== undefined ? item.phase : item.icon + item.text
                break
            case "faint":
            case "markdown":
                text += part.text
                break
            case "table":
                text += part.columns.map((col) => col.head).join("") + part.rows.map((one) => one.join("")).join("")
                break
            default:
                break
        }
    }
    return text
}
