// What a sent message carries besides what was typed, as the web transcript reads it (packages/contracts/src/core/:
// host-context.ts, mentions.ts, message-host.ts): what was open in the app a side panel sat in, and the pages a
// message mentioned. The transcript shows them as tags over the bubble, never as text. Held to the contracts' code by
// tools/sent.test.ts.

const MESSAGE_HOST = /^[a-z][a-z0-9-]{0,31}$/
const KIND = /^[a-z][a-z-]{0,31}$/
const SELECTION_MAX = 8000
const TEXT_MAX = 8000

const fromEntities = (value) =>
    value.split("&quot;").join('"').split("&gt;").join(">").split("&lt;").join("<").split("&amp;").join("&")

/** Every `name="value"` pair in `text`, the values with their entities read. */
function attributesOf(text) {
    const attributes = new Map()
    const pair = /([a-z]+)="([^"]*)"/g
    for (let match = pair.exec(text); match !== null; match = pair.exec(text))
        attributes.set(match[1] ?? "", fromEntities(match[2] ?? ""))
    return attributes
}

const CONTEXT_OPEN = "<host-context "
const CONTEXT_CLOSE = "</host-context>"
const PART_TAGS = ["selection", "text"]

/** The context a block gives (`{host, kind, title, uri?, selection?, text?}`), or null when it is not one the writer writes. */
function contextOf(block) {
    const firstLineEnd = block.indexOf("\n")
    if (firstLineEnd === -1 || !block.endsWith(`\n${CONTEXT_CLOSE}`)) return null
    const opening = block.slice(CONTEXT_OPEN.length, firstLineEnd)
    if (!opening.endsWith(">")) return null
    const attributes = attributesOf(opening.slice(0, -1))
    let body = block.slice(firstLineEnd + 1, block.length - CONTEXT_CLOSE.length - 1)
    const parts = {}
    for (const name of PART_TAGS) {
        const open = `<${name}>\n`
        const close = `\n</${name}>`
        if (!body.startsWith(open)) continue
        const end = body.indexOf(close)
        if (end === -1) return null
        parts[name] = fromEntities(body.slice(open.length, end))
        body = body.slice(end + close.length).replace(/^\n/, "")
    }
    if (body !== "") return null
    const host = attributes.get("host") ?? ""
    const kind = attributes.get("kind")
    const title = attributes.get("title")
    const uri = attributes.get("uri")
    // As the contracts' `HostContext` takes it: a kind, a title of 1 to 300 letters once trimmed, bounded parts.
    if (!MESSAGE_HOST.test(host) || kind === undefined || !KIND.test(kind) || title === undefined) return null
    const trimmed = title.trim()
    if (trimmed.length === 0 || trimmed.length > 300) return null
    if (uri !== undefined && uri.length > 2000) return null
    if (parts.selection !== undefined && parts.selection.length > SELECTION_MAX) return null
    if (parts.text !== undefined && parts.text.length > TEXT_MAX) return null
    const context = { host: host, kind: kind, title: trimmed }
    if (uri !== undefined) context.uri = uri
    for (const name of PART_TAGS) if (parts[name] !== undefined) context[name] = parts[name]
    return context
}

const MENTIONS_OPEN = "<mentions "
const MENTIONS_CLOSE = "</mentions>"
const LEGACY_OPEN = "<siyuan-context>"
const LEGACY_CLOSE = "</siyuan-context>"

/** Messages sent before the mentions block: the SiYuan extension's `<siyuan-context>` block, read from its headings. */
function splitLegacy(message) {
    const at = message.lastIndexOf(`\n\n${LEGACY_OPEN}\n`)
    const start = message.startsWith(`${LEGACY_OPEN}\n`) ? 0 : at === -1 ? -1 : at + 2
    if (start === -1) return null
    const items = []
    const head = /^### SiYuan [a-z ]+ "(.*)" \(id (\d{14}-[a-z0-9]{7})\)$/gm
    const rest = message.slice(start)
    for (let match = head.exec(rest); match !== null; match = head.exec(rest))
        items.push({ title: match[1] ?? "", uri: `siyuan://blocks/${match[2] ?? ""}` })
    if (items.length === 0) return null
    return { text: start === 0 ? "" : message.slice(0, start - 2), mentions: { source: "siyuan", items: items } }
}

/** A message read back: what was written before the mentions block, and what it mentioned (`{source, items}` or null). */
export function splitMentions(message) {
    const whole = { text: message, mentions: null }
    if (message.endsWith(`\n${LEGACY_CLOSE}`)) return splitLegacy(message) ?? whole
    if (!message.endsWith(`\n${MENTIONS_CLOSE}`)) return whole
    const at = message.lastIndexOf(MENTIONS_OPEN)
    if (at === -1 || (at > 0 && !message.slice(0, at).endsWith("\n\n"))) return whole
    const block = message.slice(at)
    const firstLineEnd = block.indexOf("\n")
    const sourceMatch = /^<mentions source="([^"]*)">$/.exec(block.slice(0, firstLineEnd))
    const source = sourceMatch === null ? undefined : sourceMatch[1]
    if (source === undefined || !MESSAGE_HOST.test(fromEntities(source))) return whole
    const items = []
    const mentionOpen = /^<mention ([^>]*)>$/gm
    for (let match = mentionOpen.exec(block); match !== null; match = mentionOpen.exec(block)) {
        const attributes = attributesOf(match[1] ?? "")
        const title = attributes.get("title")
        const trimmed = title === undefined ? "" : title.trim()
        if (trimmed === "") continue
        const uri = attributes.get("uri")
        items.push(uri === undefined ? { title: trimmed } : { title: trimmed, uri: uri })
    }
    if (items.length === 0) return whole
    return { text: at === 0 ? "" : message.slice(0, at - 2), mentions: { source: fromEntities(source), items: items } }
}

/** A message read back: what was written before the blocks, the context, and what it mentioned. */
export function splitHostContext(message) {
    const at = message.lastIndexOf(CONTEXT_OPEN)
    const context = at === -1 || (at > 0 && !message.slice(0, at).endsWith("\n\n")) ? null : contextOf(message.slice(at))
    const rest = context === null ? message : at === 0 ? "" : message.slice(0, at - 2)
    const split = splitMentions(rest)
    return { text: split.text, context: context, mentions: split.mentions }
}

const PLACE = /^(.+?)#(?:cell([1-9]\d*)(?:-L([1-9]\d*)-([1-9]\d*))?|L([1-9]\d*)-([1-9]\d*))$/

/** Where in a file or notebook a context's uri points (`{path, cell?, lines?}`). */
export function hostContextPlace(uri) {
    const match = PLACE.exec(uri)
    if (match === null) return { path: uri }
    const path = match[1] ?? uri
    const range = (a, b) => (a === undefined || b === undefined ? undefined : [Number(a), Number(b)])
    const lines = range(match[3], match[4]) ?? range(match[5], match[6])
    const place = { path: path }
    if (match[2] !== undefined) place.cell = Number(match[2])
    if (lines !== undefined) place.lines = lines
    return place
}

const nameOf = (path) => path.split(/[/\\]/).pop() || path
const linesSaid = (lines) => (lines[0] === lines[1] ? `Line ${lines[0]}` : `Lines ${lines[0]}–${lines[1]}`)

/** What a context is, in a few words, for its tag: "Looking at app.ts", "Lines 3–7 of app.ts", "A selection on <title>". */
export function describeHostContext(context) {
    if (context.kind === "file" || context.kind === "notebook") {
        const place = hostContextPlace(context.uri ?? context.title)
        const name = nameOf(place.path)
        if (place.cell !== undefined) {
            return place.lines === undefined
                ? `Cell ${place.cell} of ${name}`
                : `${linesSaid(place.lines)} of cell ${place.cell}, ${name}`
        }
        if (place.lines !== undefined) return `${linesSaid(place.lines)} of ${name}`
        return context.selection === undefined ? `Looking at ${name}` : `A selection in ${name}`
    }
    return context.selection === undefined ? `Looking at ${context.title}` : `A selection on ${context.title}`
}

/** A sent message's text as the bubble shows it, with its tags and files: `{text, context, mentions, files}`. */
export function readSent(message, splitAttached) {
    const split = splitHostContext(message)
    const attached = splitAttached(split.text)
    return { text: attached.text, context: split.context, mentions: split.mentions, files: attached.files }
}

/** One line for a message in a list (one that waits): its text, and its files' names; never what an app sent with it. */
export function sentSummary(message, splitAttached) {
    const read = splitAttached(splitHostContext(message).text)
    if (read.files.length === 0) return read.text
    const names = read.files.map((file) => file.name).join(", ")
    return read.text === "" ? names : `${read.text} (+ ${names})`
}
