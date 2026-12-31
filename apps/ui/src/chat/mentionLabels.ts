/**
 * A mention the `@` menu puts in the message box as a link (an extension's page, `@[Birthday menu](siyuan:20261118234433-s84elov)`,
 * or a chat, `@[Home servers](omp-chat:01a2…)`) shows in the box as its label only (`@Birthday menu`); the box keeps what
 * each label stands for, and the message goes out with the links back in place: an extension reads its own, and a chat's
 * is said in a block after the message (`withChatsNamed`). A label edited away is plain text again.
 */
import { splitAttached, splitHostContext, withChatLinks } from "@omp-app/contracts";

const LINK = /@\[([^\]\n]+)\]\(([a-z][a-z0-9+.-]*:[^)\s]+)\)/g;

/** The box with each mention link shortened to its label, the caret kept on the same text, and the labels learned. */
export function shortenMentions(
  text: string,
  caret: number,
  kept: Map<string, string>,
): { readonly text: string; readonly caret: number } {
  let moved = 0;
  const shortened = text.replace(LINK, (link, label: string, _target: string, at: number) => {
    const short = `@${label}`;
    kept.set(short, link);
    if (at + link.length <= caret) moved += link.length - short.length;
    return short;
  });
  return { text: shortened, caret: caret - moved };
}

/** A text as a box shows it, for a list of what was sent: each mention by its label. */
export const withLabels = (text: string): string => shortenMentions(text, 0, new Map()).text;

/** What was typed of a sent message, as its box takes it back: without what was added to it, its chats as links. */
export function typedOf(message: string): string {
  const { text, mentions } = splitHostContext(message);
  return withChatLinks(text, mentions);
}

/** As `typedOf`, and without the files named under it, which stay where they are: what is sent again from the list. */
export const wordsOf = (message: string): string => splitAttached(typedOf(message)).text.trim();
