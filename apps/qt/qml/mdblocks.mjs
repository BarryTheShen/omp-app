// A reply's Markdown read as the web's transcript reads it (`vendor/collab-web/components/transcript/Markdown.tsx`): the
// same parser (`vendor/marked.mjs`, from the web's own `@oh-my-pi/pi-utils/marked`), the same options (GFM, a line break
// for each newline) and the same extensions (math, Hide Secrets placeholders, Workbench thread ids). It gives the blocks
// `MarkdownText.qml` draws one by one, each with the web's spacing (`transcript.css`, `.tr-md`), and each block's inline
// text as Qt's rich text.
import * as M from "./vendor/marked.mjs";
import * as V from "./vendor/visuals.mjs";
import { headingSlug, isFileHref } from "./links.mjs";
import { PROPOSAL_LANGUAGE } from "./proposal.mjs";

/** A Hide Secrets placeholder (`secretPlaceholders.ts`): `$$NAME_CODE:L$$`, or the code alone. */
const PLACEHOLDER = /^\$\$(?:([A-Z0-9]+)_)?([A-Z0-9]{8,})(?::[ULCM])?\$\$/;
const PLACEHOLDER_LINE = /^ {0,3}(\$\$(?:[A-Z0-9]+_)?[A-Z0-9]{8,}(?::[ULCM])?\$\$)[ \t]*(?:\n|$)/;
/** A word that could be a thread's id: 6 to 32 lower-case letters and digits, not inside a longer word. */
const THREAD_WORD = /[a-z0-9]{6,32}/g;
// A letter, digit or `_` of any script (Qt's engine has no `\p{…}`: every character past ASCII counts).
const WORD_CHAR = /[A-Za-z0-9_\u00aa-\uffff]/;
/** The link an inline formula is wrapped in: a click on it shows its LaTeX (`MdBlocks.qml`). */
export const TEX_LINK = "omp-tex:";
/** KaTeX's `errorColor`, the colour of a formula that does not parse. */
export const KATEX_ERROR = "#cc0000";

/** An own-line display opener, `$$` or `\[` alone on its line (`math.ts`). */
const OPENER_LINE = /^ {0,3}(?:\$\$|\\\[)[ \t]*\n?$/;

/** The thread ids the text being read links (a set as `threads.mjs` `knownIds` gives it, or null). */
let known = null;

function lineAt(source, start) {
    if (start >= source.length) return "";
    const end = source.indexOf("\n", start);
    return end === -1 ? source.slice(start) : source.slice(start, end + 1);
}

/** Whether a line may start a block (`math.ts` `mayStartBlock`). */
function mayStartBlock(line, next) {
    if (line.trim() === "") return true;
    if (/^ {0,3}(?:`{3,}|~{3,})/.test(line)) return true;
    if (/^ {0,3}#{1,6}(?:\s|$)/.test(line)) return true;
    if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*\n?$/.test(line)) return true;
    if (/^ {0,3}(?:[*+-]|\d{1,9}[.)])(?:[ \t]|\n|$)/.test(line)) return true;
    if (/^ {0,3}[>[<]/.test(line)) return true;
    if (/^ {4}\S/.test(line)) return true;
    if (/^ {0,3}(?:=+|-+)[ \t]*\n?$/.test(next)) return true;
    return line.indexOf("|") !== -1 && /^[\s|:-]*-[\s|:-]*$/.test(next);
}

/** The paragraph right above an own-line display equation, ended at its opener (`math.ts` `paragraphAboveMath`). */
function paragraphAboveMath(context, source) {
    const first = lineAt(source, 0);
    if (/^ {4}/.test(first) || OPENER_LINE.test(first) || mayStartBlock(first, lineAt(source, first.length)))
        return undefined;
    let start = first.length;
    for (;;) {
        const line = lineAt(source, start);
        if (line === "") return undefined;
        if (OPENER_LINE.test(line) && M.mathBlockInContext(context, source.slice(start))) {
            const raw = source.slice(0, start);
            const text = raw.slice(0, -1);
            return { type: "paragraph", raw: raw, text: text, tokens: context.lexer.inline(text, []) };
        }
        const indented = line.trim() !== "" && /^ {4}/.test(line);
        if (!indented && mayStartBlock(line, lineAt(source, start + line.length))) return undefined;
        start += line.length;
    }
}

const parser = new M.Marked({ gfm: true, breaks: true });
parser.use({
    extensions: [
        {
            name: "math",
            level: "block",
            tokenizer: function (source) {
                const block = M.mathBlockInContext(this, source);
                if (!block) return undefined;
                return { type: "math", raw: block.raw, text: block.body, display: true };
            },
        },
        { name: "mathLeadIn", level: "block", tokenizer: function (source) { return paragraphAboveMath(this, source); } },
        {
            name: "math",
            level: "inline",
            startFrom: M.mathStartIndex,
            tokenizer: function (source) {
                const span = M.mathSpanInContext(this, source);
                // A backtick inside means prose that merely looks like math (`typesettable`).
                if (!span || span.body.indexOf("`") !== -1) return undefined;
                return { type: "math", raw: source.slice(0, span.end), text: span.body, display: span.display };
            },
        },
    ],
});
// After math: marked tries the newest extension first, and a placeholder would read as an equation.
parser.use({
    extensions: [
        {
            name: "secretPlaceholderLine",
            level: "block",
            tokenizer: function (source) {
                const match = PLACEHOLDER_LINE.exec(source);
                return match ? { type: "secretPlaceholderLine", raw: match[0], text: match[1] } : undefined;
            },
        },
        {
            name: "secretPlaceholder",
            level: "inline",
            startFrom: function (source, from) {
                const index = source.indexOf("$$", from);
                return index === -1 ? undefined : index;
            },
            tokenizer: function (source) {
                const match = PLACEHOLDER.exec(source);
                return match ? { type: "secretPlaceholder", raw: match[0] } : undefined;
            },
        },
    ],
});
parser.use({
    extensions: [
        {
            name: "threadId",
            level: "inline",
            startFrom: function (source, from) {
                if (known === null) return undefined;
                THREAD_WORD.lastIndex = from;
                for (let match = THREAD_WORD.exec(source); match !== null; match = THREAD_WORD.exec(source)) {
                    const before = match.index === 0 ? "" : source.charAt(match.index - 1);
                    const after = source.charAt(match.index + match[0].length);
                    if (known[match[0]] === true && !WORD_CHAR.test(before) && !WORD_CHAR.test(after)) return match.index;
                }
                return undefined;
            },
            tokenizer: function (source) {
                const word = /^[a-z0-9]{6,32}/.exec(source);
                if (word === null || known === null || known[word[0]] !== true) return undefined;
                if (WORD_CHAR.test(source.charAt(word[0].length))) return undefined;
                return { type: "threadId", raw: word[0] };
            },
        },
    ],
});

export function escapeHtml(text) {
    return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** marked's entities back to text (`Markdown.tsx` `unescapeHtml`). */
function unescapeHtml(raw) {
    return raw.replace(/&(amp|lt|gt|quot|apos|nbsp|#\d+|#x[0-9a-fA-F]+);/gi, function (match, entity) {
        const lower = entity.toLowerCase();
        if (lower === "nbsp") return " ";
        if (lower === "lt") return "<";
        if (lower === "gt") return ">";
        if (lower === "quot") return '"';
        if (lower === "apos") return "'";
        if (lower === "amp") return "&";
        const code = lower.charAt(1) === "x" ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    });
}

/**
 * The colours and faces inline text is drawn in: `link` (the accent's ink), `codeFill` and `codeInk` (a code span's chip
 * and words, `syntax.css`), `mono` (code's face), `codeSize` (0.86 of the text's size, in pixels), and `equation(tex,
 * display, scale)`, which typesets an equation at `scale` of the text's size (`{url, width, height}`, or null where it
 * does not parse).
 */
function codeChip(text, style) {
    // Qt draws several spaces as one, and code breaks at a space, not at its ends.
    const spaced = escapeHtml(text).replace(/^ +| +$| +(?= )/g, (run) => "&nbsp;".repeat(run.length));
    return '<span style="font-family:\'' + style.mono + '\'; font-size:' + style.codeSize + 'px; color:' + style.codeInk
        + ';">' + CHIP_PAD + spaced + CHIP_PAD + '</span>';
}

/**
 * The room at each end of a code span (the web's 5 px and its outline): a space of its own size, copied as a plain one.
 * Nothing invisible: it would go along into a terminal with the command copied.
 */
const CHIP_PAD = '<span style="font-size:10px;">&nbsp;</span>';

/** The code spans of a rich text, in order, as the text holds them, their room with them: for the chips behind them (`CodeChips.qml`). */
export function codesIn(html) {
    return html.split(CHIP_PAD).filter(function (_, at) { return at % 2 === 1; }).map(function (code) {
        return "\u00a0" + unescapeHtml(code.replace(/&nbsp;/g, "\u00a0")) + "\u00a0";
    });
}

function threadLink(id, inner, style) {
    return '<a href="omp-thread:' + escapeHtml(id) + '" style="color:' + style.link + '; text-decoration:none;">' + inner + "</a>";
}

function imageLink(alt, href, style, inLink) {
    const label = escapeHtml(alt.trim() === "" ? "Image" : "Image: " + alt);
    return inLink ? label : '<a href="' + escapeHtml(href.trim()) + '" style="color:' + style.link + '; text-decoration:none;">' + label + "</a>";
}

/** Inline tokens as Qt's rich text, as the web's renderer draws them. `inLink`: inside a link's words (no link in it). */
export function inlineHtml(tokens, style, inLink) {
    let out = "";
    for (const token of tokens || []) {
        switch (token.type) {
        case "text":
            out += token.tokens ? inlineHtml(token.tokens, style, inLink) : escapeHtml(unescapeHtml(token.text)).replace(/\n/g, "<br/>");
            break;
        case "escape":
            out += escapeHtml(unescapeHtml(token.text));
            break;
        case "strong":
            out += "<b>" + inlineHtml(token.tokens, style, inLink) + "</b>";
            break;
        case "em":
            out += "<i>" + inlineHtml(token.tokens, style, inLink) + "</i>";
            break;
        case "del":
            out += "<s>" + inlineHtml(token.tokens, style, inLink) + "</s>";
            break;
        case "br":
            out += "<br/>";
            break;
        case "codespan": {
            const text = unescapeHtml(token.text);
            const chip = codeChip(text, style);
            out += !inLink && known !== null && known[text] === true ? threadLink(text, chip, style) : chip;
            break;
        }
        case "link": {
            const inner = inlineHtml(token.tokens, style, true);
            const href = token.href.trim();
            if (inLink || href === "" || /^javascript:/i.test(href)) out += inner;
            else out += '<a href="' + escapeHtml(href) + '" style="color:' + style.link + '; text-decoration:none;">' + inner + "</a>";
            break;
        }
        case "image":
            // An image is a link, never fetched by itself (`Markdown.tsx`): a reply's address may hold a secret. One of the
            // chat's own folder on a line of its own is a block (`cutPictures`).
            out += imageLink(token.text, token.href, style, inLink);
            break;
        case "html": {
            const cleaned = token.text.replace(/<\/?(?:advisory|span|text)\b(?:\s[^>]*)?\s*\/?>/gi, "");
            out += escapeHtml(unescapeHtml(cleaned));
            break;
        }
        case "math": {
            // Typeset as the web's KaTeX (`style.equation`, the session's); where it does not parse, its source without
            // the delimiters in KaTeX's error red, as `throwOnError: false` draws it (`math.ts`); without a typesetter, as typed.
            const drawn = style.equation ? style.equation(token.text, token.display) : null;
            if (drawn !== null && !token.display) {
                const image = '<img src="' + drawn.url + '" width="' + Math.ceil(drawn.width) + '" height="' + Math.ceil(drawn.height)
                    + '" style="vertical-align: middle"/>';
                // A click shows its LaTeX with Copy (`MdBlocks.qml`, as the web's `toggleTex`); inside a link it stays the link's.
                out += inLink ? image : '<a href="' + TEX_LINK + encodeURIComponent(token.text) + '" style="text-decoration:none;">' + image + "</a>";
            }
            else if (drawn !== null) {
                const image = '<img src="' + drawn.url + '" width="' + Math.ceil(drawn.width) + '" height="' + Math.ceil(drawn.height) + '"/>';
                out += "<br/>" + (inLink ? image : '<a href="' + TEX_LINK + encodeURIComponent(token.text) + '" style="text-decoration:none;">' + image + "</a>") + "<br/>";
            }
            else if (style.equation) out += '<span style="color:' + KATEX_ERROR + ';">' + escapeHtml(token.text) + "</span>";
            else out += escapeHtml(token.raw || token.text);
            break;
        }
        case "secretPlaceholder": {
            const match = PLACEHOLDER.exec(token.raw);
            const name = match && match[1] ? match[1] : "secret";
            out += codeChip("\uD83D\uDD12 " + name, style);
            break;
        }
        case "threadId":
            out += inLink ? escapeHtml(token.raw) : threadLink(token.raw, escapeHtml(token.raw), style);
            break;
        default:
            out += escapeHtml(token.raw || "");
        }
    }
    return out;
}

/** The web's margins around each kind of block, in pixels (`transcript.css`), above and under. */
const MARGINS = { p: [6, 6], h: [14, 6], list: [6, 6], code: [10, 10], proposal: [10, 2], quote: [8, 8], table: [8, 8], hr: [12, 12], math: [4, 4],
                  figure: [10, 10], card: [10, 10], widget: [10, 10], chart: [6, 12], picture: [6, 6] };

/** The figures of the text being read (`V.findVisualFences`), in order, and how many its code blocks have taken. */
let figures = null;
let figuresTaken = 0;
/** The text's last top-level block: a table there may still be getting rows while the reply streams. */
let lastToken = null;

/**
 * A reply's figure (`apps/ui/src/visuals`, the web's `Figure`): a diagram or an SVG drawn as an image by the session
 * (`style.diagram`, `style.svgImage`), a card, or a widget; while its fence is still being written, its room is held
 * (`height`) and nothing of its source shows.
 */
function figureBlock(kind, body, style) {
    const fence = figures !== null ? figures[figuresTaken++] : undefined;
    const closed = fence === undefined ? true : fence.closed;
    const block = {
        kind: kind === "ui" ? "card" : kind === "widget" ? "widget" : "figure",
        figure: kind,
        source: body,
        closed: closed,
        title: fence !== undefined && fence.title !== undefined ? fence.title : "",
        caption: fence !== undefined && fence.caption !== undefined ? fence.caption : "",
        // A widget's `libs="three"` (`WidgetView.qml` loads them before its page).
        libs: fence !== undefined && fence.libs !== undefined ? fence.libs : [],
        height: V.estimateFigureHeight(kind, body, style.width || 600),
        drawn: null,
    };
    if (closed && kind === "mermaid" && style.diagram) block.drawn = style.diagram(body);
    if (closed && kind === "svg" && style.svgImage) block.drawn = style.svgImage(V.sizedSvg(body.trim()));
    return block;
}

/** The chart under a table with numbers (`V.tableChart`), drawn as an image; null for any other table. */
function chartBlock(token, style) {
    if (!style.svgImage || !style.chartColors || (style.streaming && token === lastToken)) return null;
    const chart = V.tableChart(
        token.header.map(function (cell) { return cell.text; }),
        token.rows.map(function (row) { return row.map(function (cell) { return cell.text; }); }),
    );
    if (chart === null) return null;
    // Qt's SVG reads no custom properties: the build-up's delays (`--d`) are left out.
    const drawn = style.svgImage(V.chartSvg(chart, style.chartColors).replace(/--d:-?\d+;/g, ""));
    return drawn === null ? null : { kind: "chart", drawn: drawn };
}

/** A picture a line is made of: `![…](a/look.png)`, its address in `<…>` when it has spaces, and maybe a title. */
const PICTURE = /!\[([^\]\n]*)\]\((<[^>\n]+>|[^()\s]+)(?:\s+"[^"\n]*")?\)/g;
/** The kinds that are drawn. */
const DRAWN = /\.(png|jpe?g|gif|webp|heic|heif|bmp|avif)$/i;

/** The pictures of a line that is nothing but pictures of the folder's own; null for any other line (`pictureText.ts`). */
export function picturesOn(line) {
    if (!/^ {0,3}!\[/.test(line) || line.replace(PICTURE, "").trim() !== "") return null;
    const found = [];
    line.replace(PICTURE, function (whole, alt, href) {
        found.push({ href: href.charAt(0) === "<" ? href.slice(1, -1) : href, alt: alt.trim() });
        return whole;
    });
    return found.every(function (one) { return isFileHref(one.href) && DRAWN.test(one.href); }) ? found : null;
}

/** A run of Markdown cut at its lines of pictures, as `{kind: "text", text}` and `{kind: "picture", href, alt}`. */
export function cutPictures(text) {
    if (text.indexOf("![") === -1) return [{ kind: "text", text: text }];
    const runs = [];
    let run = [];
    const endRun = function () {
        if (run.some(function (line) { return line.trim() !== ""; })) runs.push({ kind: "text", text: run.join("\n") });
        run = [];
    };
    let inCode = false;
    for (const line of text.split("\n")) {
        if (/^\s*(?:```|~~~)/.test(line)) inCode = !inCode;
        const pictures = inCode ? null : picturesOn(line);
        if (pictures === null) {
            run.push(line);
            continue;
        }
        endRun();
        for (const picture of pictures) runs.push({ kind: "picture", href: picture.href, alt: picture.alt });
    }
    endRun();
    return runs;
}

/** A text without the pictures it shows. */
export function withoutPictures(text) {
    if (text.indexOf("![") === -1) return text;
    return cutPictures(text).map(function (run) { return run.kind === "text" ? run.text : ""; }).join("\n");
}

/** A picture of the folder's own (`style.picture` gives its path, null for one outside the folder: a link, which says so). */
function pictureBlock(picture, style) {
    const path = style.picture ? style.picture(picture.href) : null;
    if (path === null) return { kind: "p", html: imageLink(picture.alt, picture.href, style, false) };
    return { kind: "picture", href: picture.href, alt: picture.alt, path: path };
}

/** The text of inline tokens, without marks (a heading's words for its anchor). */
function plain(tokens) {
    let out = "";
    for (const token of tokens || []) {
        if (token.tokens) out += plain(token.tokens);
        else if (token.type === "br") out += " ";
        else out += unescapeHtml(token.text || token.raw || "");
    }
    return out;
}

/**
 * A paragraph's words, split round its display equations: each of those is a block of its own (`.tr-math`), centred in
 * the column with 4 px above and under. `own` is the paragraph's margin, which its first and last piece keep.
 */
function paragraphOf(tokens, style, own, tight) {
    const pieces = [[]];
    for (const token of tokens) {
        if (token.type === "math" && token.display && style.equation) pieces.push(token, []);
        else pieces[pieces.length - 1].push(token);
    }
    const said = pieces.filter(function (piece) {
        // A line's end right before an equation makes no line of its own.
        if (pieces.length > 1 && Array.isArray(piece) && piece.length > 0 && piece[piece.length - 1].type === "br") piece.pop();
        return pieces.length === 1 || !Array.isArray(piece) || plain(piece).trim() !== "";
    });
    return said.map(function (piece, index) {
        const words = Array.isArray(piece);
        const inside = words ? 0 : MARGINS.math[0];
        const block = words ? { kind: "p", html: inlineHtml(piece, style, false) } : mathBlock(piece, style);
        if (said.length > 1 || !words)
            block.margins = [Math.max(inside, index === 0 ? own : 0), Math.max(inside, index === said.length - 1 ? own : 0)];
        if (tight) block.tight = true;
        return block;
    });
}

function mathBlock(token, style) {
    return { kind: "math", tex: token.text, drawn: style.equation ? style.equation(token.text, true) : null };
}

function blocksOf(tokens, style, inItem) {
    const out = [];
    for (const token of tokens) {
        switch (token.type) {
        case "space":
        case "def":
            break;
        case "paragraph":
            out.push(...paragraphOf(token.tokens, style, inItem ? 2 : MARGINS.p[0], false));
            break;
        case "text":
            // A tight list item's words: a paragraph without the paragraph's own margins.
            out.push(...paragraphOf(token.tokens || [{ type: "text", text: token.text }], style, 0, true));
            break;
        case "heading": {
            const words = plain(token.tokens);
            const html = inlineHtml(token.tokens, sized(style, headingPx(token.depth) / 14), false);
            out.push({ kind: "h", level: token.depth, html: html, slug: headingSlug(words), text: words });
            break;
        }
        case "code": {
            const language = /^\S*/.exec(token.lang || "")[0];
            if (V.VISUAL_KINDS.indexOf(language) !== -1) {
                out.push(figureBlock(language, token.text.replace(/\n$/, ""), style));
                break;
            }
            out.push({ kind: language === PROPOSAL_LANGUAGE ? "proposal" : "code", code: token.text.replace(/\n$/, ""), language: language });
            break;
        }
        case "blockquote": {
            const blocks = blocksOf(token.tokens, style, false);
            // Its own 2 px of padding keep its first and last block's margins inside it (CSS's margins do not pass padding).
            const outer = function (block, side) { return (block.margins ?? MARGINS[block.kind])[side]; };
            const over = blocks.length === 0 ? 0 : outer(blocks[0], 0);
            const under = blocks.length === 0 ? 0 : outer(blocks[blocks.length - 1], 1);
            out.push({ kind: "quote", blocks: blocks, over: over, under: under });
            break;
        }
        case "list":
            out.push({
                kind: "list",
                ordered: token.ordered,
                start: token.start === "" || token.start === undefined ? 1 : Number(token.start),
                items: token.items.map(function (item) {
                    return { task: item.task === true, checked: item.checked === true,
                             blocks: blocksOf(item.tokens.filter(function (each) { return each.type !== "checkbox"; }), style, true) };
                }),
            });
            break;
        case "table": {
            const cells = sized(style, TABLE_PX / 14);
            out.push({
                kind: "table",
                align: token.align.map(function (each) { return each || "left"; }),
                head: token.header.map(function (cell) { return inlineHtml(cell.tokens, cells, false); }),
                rows: token.rows.map(function (row) { return row.map(function (cell) { return inlineHtml(cell.tokens, cells, false); }); }),
            });
            const chart = chartBlock(token, style);
            if (chart !== null) out.push(chart);
            break;
        }
        case "hr":
            out.push({ kind: "hr" });
            break;
        case "math":
            out.push(mathBlock(token, style));
            break;
        case "secretPlaceholderLine":
            out.push({ kind: "p", html: inlineHtml([{ type: "secretPlaceholder", raw: token.text }], style, false) });
            break;
        case "html": {
            const cleaned = token.text.replace(/<\/?(?:advisory|span|text)\b(?:\s[^>]*)?\s*\/?>/gi, "");
            if (cleaned.trim() !== "") out.push({ kind: "p", html: escapeHtml(unescapeHtml(cleaned)) });
            break;
        }
        default:
            if (token.raw && token.raw.trim() !== "") out.push({ kind: "p", html: escapeHtml(token.raw) });
        }
    }
    // Each block's space above: the larger of its own margin and the one before's (CSS's margins collapse), none for the
    // first. In a list item a paragraph's margins are 2 px (`.tr-md li > p`) and a tight item's words have none.
    const margin = function (block, side) {
        if (block.margins) return block.margins[side];
        if (inItem && block.kind === "p") return block.tight ? 0 : 2;
        return MARGINS[block.kind][side];
    };
    for (let index = 0; index < out.length; index++) {
        const block = out[index];
        block.gap = index === 0 ? 0 : Math.max(margin(out[index - 1], 1), margin(block, 0));
    }
    return out;
}

/** A table's words, in px to the text's 14 (`.tr-md table { font-size: 12.5px }`). */
export const TABLE_PX = 12.5;

/** A heading's size, in px to the text's 14: collab-web's 17, 15, 14 and 13 (`index.css`). */
export function headingPx(level) {
    return level === 1 ? 17 : level === 2 ? 15 : level === 3 ? 14 : 13;
}

/** The same in a text's face (`MdPart.qml`), whose own 14 is `face.heading`. */
export function headingSize(face, level) {
    return Math.round(face.heading * headingPx(level) / 14);
}

/**
 * `style` for words drawn at `scale` of the text's size (a heading's, a table's): code chips and equations scale with
 * them, as the web's `em` sizes do.
 */
function sized(style, scale) {
    if (scale === 1) return style;
    return Object.assign({}, style, {
        codeSize: Math.round(style.codeSize * scale * 10) / 10,
        equation: style.equation ? function (tex, display) { return style.equation(tex, display, scale); } : style.equation,
    });
}

/**
 * The blocks of `markdown`, with the thread ids in `ids` (or null) as links, in `style` (see `codeChip`). `part` is for a
 * part of a longer text (`parts`): whether it is the `first` and the `last` of it, and the links the text has `defined`.
 */
export function blocks(markdown, ids, style, part) {
    const { first, last, defined } = part ?? WHOLE;
    known = ids;
    try {
        // A reply's figures, their fences repaired first (a diagram type on the fence line, an indented or unclosed
        // fence), as the web reads them; whether each was closed is the original text's.
        const text = style.streaming ? holdBack(markdown) : markdown;
        figures = V.findVisualFences(text);
        figuresTaken = 0;
        const source = figures.length > 0 ? V.repairVisualFences(text) : text;
        const runs = cutPictures(source);
        const out = [];
        runs.forEach(function (run, index) {
            let of;
            if (run.kind === "picture") of = [pictureBlock(run, style)];
            else {
                const tokens = parser.lexer(defined === "" ? run.text : defined + "\n\n" + run.text);
                lastToken = index === runs.length - 1 && tokens.length > 0 ? tokens[tokens.length - 1] : null;
                of = blocksOf(tokens, style, false);
            }
            if (of.length > 0) of[0].gap = between(out, of);
            out.push(...of);
        });
        // A code block keeps its own space at a text's beginning and end too (`.tr-md .tr-code` comes after the rule that
        // takes it from the others).
        if (first && out.length > 0 && out[0].kind === "code") out[0].gap = MARGINS.code[0];
        if (last && out.length > 0 && out[out.length - 1].kind === "code") out[out.length - 1].foot = MARGINS.code[1];
        return out;
    } catch (error) {
        return [{ kind: "p", html: escapeHtml(markdown).replace(/\n/g, "<br/>"), gap: 0 }];
    } finally {
        known = null;
        figures = null;
        lastToken = null;
    }
}

const WHOLE = { first: true, last: true, defined: "" };

/** The space between two parts of a text, by the blocks they end and begin with (`blocksOf`'s, for those in one part). */
export function between(above, below) {
    if (above.length === 0 || below.length === 0) return 0;
    const over = above[above.length - 1];
    return Math.max((over.margins ?? MARGINS[over.kind])[1], (below[0].margins ?? MARGINS[below[0].kind])[0]);
}

/** A line that opens a code fence, in a list item or a quote too; one that closes one; one of a list; a link's definition. */
const OPENS = /^(?:\s|>|[-*+]\s|\d{1,9}[.)]\s)*(`{3,}(?=[^`]*$)|~{3,})/;
const CLOSES = /^[\s>]*(`{3,}|~{3,})\s*$/;
const LISTED = /^(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;
const DEFINES = /^ {0,3}\[[^\]]+\]:\s*\S/;
/** A line's first so many characters tell what it is (a list's number has at most nine figures). */
const TELLS = 12;

/**
 * A long Markdown in parts of `least` characters or a little more, each read and drawn by itself, and all of them as the
 * whole would be: a part ends where a block ends, not in a fence, a list or an equation, unless it is 8,000 characters long
 * by then (a paragraph's reading takes the square of its length). The text before it alone says where one ends, so the
 * parts of a reply stay as they are while it grows: with what this gave for the text before it as `was`, only the last is
 * gone over again. `{ text, starts, parts, links, defined }`: where each part starts, the parts, and the text's link
 * definitions, which any part may use.
 */
export function parts(text, least, was) {
    const goesOn = was !== undefined && was.text.length <= text.length && text.startsWith(was.text);
    const starts = goesOn ? was.starts.slice() : [0];
    let from = starts[starts.length - 1];
    const links = goesOn ? was.links.filter(function (link) { return link.at < from; }) : [];
    const most = Math.max(4 * least, 8000);
    let fence = "";
    let equation = false;
    let listed = false;
    let blank = true;
    const cut = function (at) {
        starts.push(at);
        from = at;
        equation = false;
        listed = false;
    };
    for (let at = from; at < text.length && (text.length > least || goesOn);) {
        const next = text.indexOf("\n", at);
        const end = next === -1 ? text.length : next;
        const line = text.slice(at, end);
        if (fence !== "") {
            const closes = CLOSES.exec(line);
            if (closes !== null && closes[1].charAt(0) === fence.charAt(0) && closes[1].length >= fence.length) fence = "";
            blank = false;
        } else if (line.trim() === "") {
            blank = true;
        } else {
            const item = LISTED.test(line);
            const edge = !/^\s/.test(line);
            // It ends what was before it: a heading always does, another line after an empty one, if it goes on no list.
            const begins = /^#{1,6}(?:\s|$)/.test(line) || (blank && edge && !(item && listed));
            const size = at - from;
            // A table's rows and a quote's lines stay together four times longer still.
            const row = line.charAt(0) === ">" || line.slice(0, most).indexOf("|") !== -1;
            if (begins && !equation && size >= least && (next !== -1 || line.length >= TELLS)) cut(at);
            else if (next !== -1 || line.length > most)
                if ((size >= most && edge && (blank || !row)) || size >= 4 * most) cut(at);
            if (begins) listed = item;
            else if (item) listed = true;
            for (let start = at; end - start > most; start = from) {
                const space = text.lastIndexOf(" ", start + most);
                cut(space > start + least ? space + 1 : start + most);
            }
            if (DEFINES.test(line)) links.push({ at: at, line: line });
            if (line.split("$$").length % 2 === 0) equation = !equation;
            const opens = OPENS.exec(line);
            if (opens !== null) fence = opens[1];
            blank = false;
        }
        at = end + 1;
    }
    return {
        text: text,
        starts: starts,
        parts: starts.map(function (start, index) { return index === starts.length - 1 ? text.slice(start) : text.slice(start, starts[index + 1]); }),
        links: links,
        defined: starts.length === 1 ? "" : links.map(function (link) { return link.line; }).join("\n"),
    };
}

/** A streaming text without a last line that starts a figure's fence (` ```mer `): it waits until its language is known. */
function holdBack(markdown) {
    const cut = markdown.lastIndexOf("\n") + 1;
    const line = markdown.slice(cut).replace(/^\s+/, "");
    if (!/^(```|~~~)/.test(line)) return markdown;
    const word = line.replace(/^[`~]+/, "").trim().toLowerCase();
    const starts = word === "" || V.VISUAL_KINDS.some(function (kind) { return kind.indexOf(word) === 0 || word.indexOf(kind) === 0; });
    return starts ? markdown.slice(0, cut) : markdown;
}

/** A block, list item or cell that is no longer there: what drew it goes a moment later. */
export const NOTHING = { kind: "p", html: "", gap: 0, blocks: [], items: [], head: [], rows: [], align: [], code: "", language: "", level: 2 };

/** Where a text longer than `most` characters is cut: after the last line that ends near it, or right there. */
export function cutAt(text, most) {
    if (text.length <= most) return text.length;
    const line = text.lastIndexOf("\n", most);
    return line > most - 2000 && line > 0 ? line : most;
}

/** A long text in pieces of at most `most` characters, each ending with a line where one ends near. */
export function pieces(text, most) {
    const out = [];
    let from = text.charAt(0) === "\n" ? 1 : 0;
    while (from < text.length) {
        const line = from + most >= text.length ? -1 : text.lastIndexOf("\n", from + most);
        const end = from + most >= text.length ? text.length : line > from + most - 2000 ? line : from + most;
        out.push(text.substring(from, end));
        from = text.charAt(end) === "\n" ? end + 1 : end;
    }
    return out;
}

/** Text as it is, for a rich text: nothing in it is formatted. */
export function plainHtml(text) {
    return escapeHtml(text).replace(/\n/g, "<br/>");
}

/** An ordered list's marker for its `index`th item from `start`; a bullet for any other list. */
export function marker(ordered, start, index) {
    return ordered ? String(start + index) + "." : "\u2022";
}
