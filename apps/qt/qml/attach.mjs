// What goes with a message from the box, in the web app's rules (apps/ui/src/chat/: attachments.ts, attachedFiles.ts,
// imageMarkers.ts; packages/contracts/src/core/: attached-files.ts, image-markers.ts; panels/files/: transfer.ts,
// names.ts), held to them by tools/attach.test.ts.

/** The picture types omp's models read, by a name's extension. */
export const PICTURE_TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" }

/** The pictures one message may carry, in bytes (the connection takes 16 MB a message; base64 adds a third). */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024

/** The largest file a message takes, in bytes: the server's upload limit. */
export const MAX_FILE_BYTES = 100 * 1024 * 1024

/** A size as people read it: bytes, KB or MB. */
export function sizeText(bytes) {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** Why a file larger than the server takes is not attached. */
export function tooLargeText(name, size) {
    const MB = 1024 * 1024
    return `${name} is not attached: a file can be up to ${MAX_FILE_BYTES / MB} MB, and this one is ${(size / MB).toFixed(1)} MB.`
}

function splitName(name) {
    const dot = name.lastIndexOf(".")
    return dot <= 0 ? [name, ""] : [name.slice(0, dot), name.slice(dot)]
}

/** "Keep both": the first `name (n).ext` not in `taken` (an array or a Set). */
export function keepBothName(name, taken) {
    const has = Array.isArray(taken) ? (value) => taken.includes(value) : (value) => taken.has(value)
    const [stem, extension] = splitName(name)
    for (let n = 1; ; n += 1) {
        const candidate = `${stem} (${n})${extension}`
        if (!has(candidate)) return candidate
    }
}

const HEADER = "Attached files (in this chat's local:// folder):"
const LINE = /^- `local:\/\/([^`]+)` \(([^()]+)\)$/
const ESCAPED = new Set(["%", "?", "#", "\\", "`"])

/** A file's `local://` address as omp reads it: a space as it is, `%` as `%25`, and so on. */
export function localUrl(name) {
    let url = "local://"
    for (const char of name) {
        const code = char.codePointAt(0) ?? 0
        url += ESCAPED.has(char) || code < 0x20 || code === 0x7f ? encodeURIComponent(char) : char
    }
    return url
}

/** The message omp gets: the typed text, then a paragraph naming each file (`{name, size}`) by its address and size. */
export function withAttached(text, files) {
    if (files.length === 0) return text
    const lines = files.map((file) => `- \`${localUrl(file.name)}\` (${file.size})`)
    const paragraph = [HEADER].concat(lines).join("\n")
    return text === "" ? paragraph : `${text}\n\n${paragraph}`
}

/** A message read back: its typed text and the files its paragraph names; a message without that paragraph is all text. */
export function splitAttached(message) {
    const whole = { text: message, files: [] }
    const at = message.lastIndexOf(HEADER)
    if (at === -1 || (at > 0 && !message.slice(0, at).endsWith("\n\n"))) return whole
    const parts = message.slice(at + HEADER.length).split("\n")
    const rest = parts[0]
    const lines = parts.slice(1)
    while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop()
    if (rest !== "" || lines.length === 0) return whole
    const files = []
    for (const line of lines) {
        const match = LINE.exec(line)
        if (match === null) return whole
        let name
        try {
            name = decodeURIComponent(match[1] ?? "")
        } catch (error) {
            return whole
        }
        files.push({ name: name, size: match[2] ?? "" })
    }
    return { text: at === 0 ? "" : message.slice(0, at - 2), files: files }
}

/** Why a message does not go with these files: the first that is not up; "" when all are (`useMessageBox.ts`). */
export function notUploaded(files) {
    const missing = files.find((file) => (file.failed ?? "") !== "")
    return missing === undefined ? "" : `${missing.name} is not uploaded: ${missing.failed}`
}

const MARKER_SOURCE = "\\[Image #([1-9]\\d*)(?:,[^\\]\\n]*)?\\]"

/** The marker for the `n`th picture: with its size (`{width, height}`) when known, as omp writes it. */
export function imageMarker(n, size) {
    return size === undefined || size === null ? `[Image #${n}]` : `[Image #${n}, ${size.width}x${size.height}]`
}

/** The picture numbers the text's markers name, in order of first appearance. */
export function markedImages(text) {
    const seen = []
    const marker = new RegExp(MARKER_SOURCE, "g")
    for (let match = marker.exec(text); match !== null; match = marker.exec(text)) {
        const n = Number(match[1])
        if (!seen.includes(n)) seen.push(n)
    }
    return seen
}

/** The text with each marker's number changed by `to`: a number, or null to take the marker out (and one space before). */
export function renumberImageMarkers(text, to) {
    return text.replace(new RegExp(` ?${MARKER_SOURCE}`, "g"), (whole, number) => {
        const n = Number(number)
        const next = to(n)
        if (next === null) return ""
        if (next === n) return whole
        const head = `[Image #${number}`
        return whole.replace(head, `[Image #${next}`)
    })
}

/** A marker the app wrote, with its picture's size; one without may be a person's own words. */
const WRITTEN_MARKER = / ?\[Image #([1-9]\d*),[^\]\n]*\]/g

/**
 * What a message sends: when its text names any of its `count` pictures, only the named ones go, numbered 1..K in
 * their order; a text that names none sends every picture. `keep` holds the pictures' places. The app's marker for a
 * picture that is not here (it was added on another device, whose text came to this one) is taken out.
 */
export function compactImageMarkers(typed, count) {
    const text = typed.replace(WRITTEN_MARKER, (whole, n) => (Number(n) > count ? "" : whole)).trim()
    const named = markedImages(text).filter((n) => n <= count)
    const all = Array.from({ length: count }, (_, index) => index)
    if (named.length === 0) return { text: text, keep: all }
    const keep = named.slice().sort((a, b) => a - b).map((n) => n - 1)
    const next = new Map(keep.map((place, index) => [place + 1, index + 1]))
    return { text: renumberImageMarkers(text, (n) => (n > count ? n : (next.get(n) ?? n))), keep: keep }
}

/** What goes in at the caret for pictures just added: their markers, a space before when the text needs one, one after. */
export function markersAt(before, markers) {
    return `${before === "" || /\s$/.test(before) ? "" : " "}${markers.join(" ")} `
}

const pasteLines = (value) =>
    value
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== "" && !line.startsWith("#"))

/**
 * Text longer than this goes in as a file (`BoxField.tsx` `LONG_PASTE`): in the message it is read again with everything
 * written later, and the box itself slows down under it.
 */
const LONG_PASTE = 50_000

/**
 * Whether a paste holds files a file manager copied: their `file://` addresses, or their paths as its only text. A long
 * text of paths is a listing, not files to attach.
 */
export function pastesCopiedFiles(uriList, text) {
    if (pasteLines(uriList).some((line) => line.startsWith("file://"))) return true
    if (text.length > LONG_PASTE) return false
    const paths = pasteLines(text)
    return paths.length > 0 && paths.every((line) => line.startsWith("file://") || line.startsWith("/"))
}

/** Whether pasted `text` goes in as a file, into a box that takes files and holds `pictures`: not the box's own words. */
export function pastesAsFile(text, pictures) {
    return text.length > LONG_PASTE && (pictures === 0 || markedImages(text).length === 0)
}

/** The paths of the files such a paste names (its addresses, else its text's lines), decoded. */
export function copiedPaths(uriList, text) {
    const addresses = pasteLines(uriList).filter((line) => line.startsWith("file://"))
    const lines = addresses.length > 0 ? addresses : pasteLines(text)
    return lines.map((line) => {
        if (!line.startsWith("file://")) return line
        const path = line.slice("file://".length).replace(/^[^/]*/, "")
        try {
            return decodeURIComponent(path)
        } catch (error) {
            return path
        }
    })
}
