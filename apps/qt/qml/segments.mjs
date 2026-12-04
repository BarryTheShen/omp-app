// A reply's Markdown cut into prose and fenced code blocks, so that each code block is drawn on its own (`CodeBlock.qml`:
// a Copy button, the code's colours) and the prose between them as Markdown. Fences as CommonMark's: three or more
// backticks or tildes, indented at most three spaces, closed by a line of at least as many of the same mark (or the end
// of the text); an info string's first word is the language. A fence deeper in a list item stays in the prose.

const OPEN = /^( {0,3})(`{3,}|~{3,})(.*)$/;

/** `[{kind: "prose", text}, {kind: "code", language, code}, …]`, in order; no empty prose. */
export function segments(markdown) {
    const lines = markdown.split("\n");
    const out = [];
    let prose = [];
    const flush = () => {
        const text = prose.join("\n");
        if (text.trim() !== "") out.push({ kind: "prose", text: text });
        prose = [];
    };
    let index = 0;
    while (index < lines.length) {
        const open = OPEN.exec(lines[index]);
        // A backtick fence's info string has no backtick (CommonMark: that line is inline code instead).
        if (open === null || (open[2].charAt(0) === "`" && open[3].indexOf("`") !== -1)) {
            prose.push(lines[index]);
            index++;
            continue;
        }
        flush();
        const indent = open[1].length;
        const mark = open[2];
        const close = new RegExp("^ {0,3}" + (mark.charAt(0) === "`" ? "`" : "~") + "{" + mark.length + ",}\\s*$");
        const code = [];
        index++;
        while (index < lines.length && !close.test(lines[index])) {
            // A fenced line loses as much of its leading space as the fence had.
            let line = lines[index];
            let strip = 0;
            while (strip < indent && line.charAt(strip) === " ") strip++;
            code.push(line.slice(strip));
            index++;
        }
        index++;
        const info = open[3].trim();
        out.push({ kind: "code", language: info === "" ? "" : info.split(/\s+/)[0], code: code.join("\n") });
    }
    flush();
    return out;
}

const escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Code as rich text, its spaces and lines kept: each run in its colour (`colours[name]`, the theme's `syn-*`), the
 * rest in the text's own. `runs`: the session's `highlightCode` (`[[name, text], …]`, or its JSON); empty or null for
 * code of a language it does not know, which shows as it is.
 */
export function codeHtml(runs, code, colours) {
    const list = typeof runs === "string" ? (runs === "" ? null : JSON.parse(runs)) : runs;
    let body = "";
    if (list === null || list === undefined) body = escapeHtml(code);
    else
        for (let index = 0; index < list.length; index++) {
            const name = list[index][0];
            const text = escapeHtml(list[index][1]);
            const colour = name === "" ? undefined : colours[name];
            body += colour === undefined ? text : '<span style="color:' + colour + '">' + text + "</span>";
        }
    return '<div style="white-space:pre-wrap">' + body + "</div>";
}
