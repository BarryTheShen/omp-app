// What a link in a reply or a thread's text does, as the web app's (`components/transcript/Markdown.tsx`,
// `fileHref.ts`, `links/fileLinks.ts`): a Workbench thread opens in Workbench, `#section` scrolls the same text to that
// heading, a file opens in the app's viewer (only the chat folder's own files), a SiYuan block or a web page or mail
// goes to the system, anything else does nothing.

/** omp-app: a Workbench thread's link, `omp-thread:<its id>` (also what `threads.mjs` writes for a bare id). */
const THREAD_LINK = /^omp-thread:([A-Za-z0-9_-]{1,64})$/;
/** A SiYuan block's link: its creation time to the second and seven letters or digits. */
const SIYUAN_BLOCK = /^siyuan:\/\/blocks\/(\d{14}-[a-z0-9]{7})\/?$/;

/** Names a file: a path, or `file:`; not a page, mail, `#anchor` or `//host`. `name.ext:12` is a file and its line. */
export function isFileHref(href) {
    const trimmed = href.trim();
    if (trimmed === "" || trimmed.charAt(0) === "#" || trimmed.indexOf("//") === 0) return false;
    if (/^[\w.-]+\.\w+:\d+(:\d+)?$/.test(trimmed)) return true;
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed);
    return scheme === null || scheme[1].toLowerCase() === "file";
}

/** The files a Markdown text links to (`[name](path)`), each once: known from the text alone, before it is drawn. */
export function linkedFiles(markdown) {
    const found = new Set();
    const link = /\]\((?:<([^>\n]+)>|([^()\s]+))(?:\s+"[^"\n]*")?\)/g;
    for (let one = link.exec(markdown); one !== null; one = link.exec(markdown)) {
        const href = one[1] !== undefined ? one[1] : one[2];
        if (isFileHref(href)) found.add(href);
    }
    return Array.from(found);
}

/** The files of the folder that a text links to, by their paths in it (`resolveFileLink`). */
export function filesIn(markdown, folder, from) {
    return linkedFiles(markdown).map((href) => resolveFileLink(href, folder, from))
        .filter((link) => link.kind === "file").map((link) => link.path);
}

/**
 * What a link does: `{kind: "thread", value: id}`, `{kind: "anchor", value: fragment}`, `{kind: "file", value: href}`,
 * `{kind: "system", value: url}` (a SiYuan block, http, https, mail), or `{kind: "none"}`. The scheme is read as a
 * browser reads it: control characters and spaces before it, and tabs and line breaks in it, do not count.
 */
export function linkKind(href) {
    const trimmed = href.trim();
    const thread = THREAD_LINK.exec(trimmed);
    if (thread !== null) return { kind: "thread", value: thread[1] };
    if (trimmed.charAt(0) === "#") return { kind: "anchor", value: trimmed.slice(1) };
    if (isFileHref(trimmed)) return { kind: "file", value: trimmed };
    const block = SIYUAN_BLOCK.exec(trimmed);
    if (block !== null) return { kind: "system", value: "siyuan://blocks/" + block[1] };
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed.replace(/^[\u0000-\u0020]+/, "").replace(/[\t\n\r]/g, ""));
    const name = scheme === null ? "" : scheme[1].toLowerCase();
    if (name === "https" || name === "http" || name === "mailto") return { kind: "system", value: trimmed };
    return { kind: "none" };
}

/**
 * An address a chat, a thread or a tool names, as far as the system may open it (a web page, a mail, a SiYuan block); ""
 * for every other: another program's address starts that program, with words of the writer's choice.
 */
export function outside(href) {
    const link = linkKind(String(href ?? ""))
    return link.kind === "system" ? link.value : ""
}

/**
 * The characters a heading's anchor drops, as GitHub's (github-slugger keeps letters, marks, numbers and `_` of any
 * script, spaces and `-`): ASCII punctuation and symbols, Latin-1's, and the Unicode blocks of punctuation, symbols,
 * arrows, shapes, dingbats and emoji. Qt's engine has no `\p{…}`, so these are named by range.
 */
const DROPPED = new RegExp(
    "[!-,./:-@\\[-^`{-~\\u00a1-\\u00bf\\u00d7\\u00f7\\u2000-\\u206f\\u20a0-\\u20cf\\u2100-\\u214f\\u2190-\\u2bff"
        + "\\u2e00-\\u2e7f\\u3000-\\u3003\\u3008-\\u3020\\u3030\\ufe10-\\ufe1f\\ufe30-\\ufe4f\\uff01-\\uff0f"
        + "\\uff1a-\\uff20\\uff3b-\\uff40\\uff5b-\\uff65\\ufe0f\\u200d]"
        + "|\\ud83c[\\udc00-\\udfff]|\\ud83d[\\udc00-\\udfff]|\\ud83e[\\udc00-\\udfff]",
    "g",
);

/** A heading's anchor as GitHub writes it: "For AI agents" → `for-ai-agents`, "中文" → `中文`. */
export function headingSlug(text) {
    return text.trim().toLowerCase().replace(DROPPED, "").replace(/ /g, "-");
}

/** Which of the headings (their slugs, in order) `#fragment` names, a repeat's anchor getting `-1`, `-2`; -1 when none. */
export function headingIndex(slugs, fragment) {
    let wanted;
    try {
        wanted = decodeURIComponent(fragment).toLowerCase();
    } catch (error) {
        wanted = fragment.toLowerCase();
    }
    const seen = {};
    for (let index = 0; index < slugs.length; index++) {
        const slug = slugs[index];
        const count = Object.prototype.hasOwnProperty.call(seen, slug) ? seen[slug] : 0;
        seen[slug] = count + 1;
        if ((count === 0 ? slug : slug + "-" + count) === wanted) return index;
    }
    return -1;
}

/**
 * The file a link names in the chat's folder: `{kind: "file", path}` relative to it, or `{kind: "outside", path}`.
 * `file://` and escapes decoded, `?query`, `#fragment` and `:line[:column]` dropped, `.` and `..` resolved; a path
 * leaving the folder, absolute elsewhere, or from a home folder (`~`) is outside, so a reply's link can open only the
 * chat's own files. `from`: the folder inside it a relative link starts in (a Markdown file's own, for its links).
 */
export function resolveFileLink(href, folder, from) {
    let raw = href.trim();
    if (/^file:/i.test(raw)) {
        const path = /^file:(?:\/\/[^/]*)?(\/[^?#]*)/i.exec(raw);
        if (path === null) return { kind: "outside", path: raw };
        raw = path[1];
    }
    raw = raw.replace(/[?#][\s\S]*$/, "");
    try {
        raw = decodeURIComponent(raw);
    } catch (error) {
        // An escape that is not one stays as written.
    }
    raw = raw.replace(/:\d+(?::\d+)?$/, "");
    if (raw.charAt(0) === "~") return { kind: "outside", path: raw };
    const root = folder.replace(/\/+$/, "");
    const start = (from === undefined ? "" : from).replace(/^\/+|\/+$/g, "");
    const base = start === "" ? root : root + "/" + start;
    const parts = [];
    const segments = (raw.charAt(0) === "/" ? raw : base + "/" + raw).split("/");
    for (let index = 0; index < segments.length; index++) {
        const part = segments[index];
        if (part === "" || part === ".") continue;
        if (part === "..") parts.pop();
        else parts.push(part);
    }
    const full = "/" + parts.join("/");
    const path = full.slice(root.length + 1);
    if (full.indexOf(root + "/") !== 0 || path === "" || path.indexOf("\u0000") !== -1 || path.length > 4096)
        return { kind: "outside", path: full };
    return { kind: "file", path: path };
}

/** A heading's words as the reader sees them: links and pictures as their words, code and emphasis marks gone. */
function plainInline(text) {
    return text
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/`+([^`]*)`+/g, "$1")
        .replace(/(\*\*|__)(.+?)\1/g, "$2")
        .replace(/~~(.+?)~~/g, "$1")
        .replace(/\*(.+?)\*/g, "$1")
        .replace(/(^|[^\w])_(.+?)_(?=[^\w]|$)/g, "$1$2")
        .trim();
}

/** The words of Markdown's headings (`#` to `######`), in order, outside code blocks. */
export function headingTexts(markdown) {
    const out = [];
    const lines = markdown.split("\n");
    let fence = null;
    for (let index = 0; index < lines.length; index++) {
        const line = lines[index];
        const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line);
        if (fence !== null) {
            if (mark !== null && mark[1].charAt(0) === fence.charAt(0) && mark[1].length >= fence.length) fence = null;
            continue;
        }
        if (mark !== null) {
            fence = mark[1];
            continue;
        }
        const heading = /^ {0,3}#{1,6}(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(line);
        if (heading !== null) out.push(plainInline(heading[1] === undefined ? "" : heading[1]));
    }
    return out;
}
