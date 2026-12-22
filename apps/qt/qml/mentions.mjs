// A mention an extension's `@` row puts in a box as a link (`@[Birthday menu](siyuan:20261118234433-s84elov)`) shows in
// it as its label only (`@Birthday menu`); the box keeps what each label stands for, and the message goes out with the
// links back in place, which the extension reads. A label edited away is plain text again. The web's
// `chat/mentionLabels.ts`, held to it by `tools/mentions.test.ts`.
import { WORD } from "./boxtokens.mjs";

/**
 * The box with each mention link shortened to its label and the caret kept on the same text: `{text, caret, links}`,
 * `links` what each label stands for (`{"@Birthday menu": "@[Birthday menu](siyuan:…)"}`).
 */
export function shortenMentions(text, caret) {
  const links = {};
  let moved = 0;
  const shortened = text.replace(/@\[([^\]\n]+)\]\(([a-z][a-z0-9+.-]*:[^)\s]+)\)/g, (link, label, _target, at) => {
    const short = "@" + label;
    links[short] = link;
    if (at + link.length <= caret) moved += link.length - short.length;
    return short;
  });
  return { text: shortened, caret: caret - moved, links: links };
}

/** The message as sent: each label still in it as a whole mention (not part of a longer word) back as its link. */
export function expandMentions(text, links) {
  let out = text;
  // Longer labels first, so `@Menu 2` is never read as `@Menu` and a stray "2".
  const labels = Object.keys(links).sort((a, b) => b.length - a.length);
  for (const short of labels) {
    const escaped = short.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp("(^|\\s)" + escaped + "(?![" + WORD + "])", "g"), (_all, before) => before + links[short]);
  }
  return out;
}
