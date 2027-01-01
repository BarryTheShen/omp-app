/**
 * The chats a person names in a message (`@` in a message box: "ask @Home servers what it changed"). In the box a name
 * stands alone, for the link `@[Home servers](omp-chat:<id>)`:
 * - What is written in a Workbench thread keeps the link: every app draws the thread's Markdown.
 * - A chat's message goes out with the names alone, and which chats they are in the block after it (`withChatsNamed`,
 *   `mentions.ts`): the chat's name made of its first words, a notice on a phone and a search show the text as it is.
 */
import { ThreadId } from "./ids";
import { expandMentions, type SentMentions, withMentions } from "./mentions";

const SCHEME = "omp-chat:";
/** A name longer than this is cut: it stands in the middle of a sentence. */
const NAME_MAX = 60;
const LINK = /@\[([^\]\n]+)\]\(omp-chat:([^)\s]+)\)/g;

/** A chat's or a thread's name within a sentence: cut when it is long, never through an emoji. */
export const shortName = (name: string, most = NAME_MAX): string =>
  name.length <= most
    ? name
    : `${name
        .slice(0, most - 1)
        .replace(/[\ud800-\udbff]$/, "")
        .trimEnd()}…`;

/**
 * A chat's name as a mention has it: on one line, no brackets (its link ends at them), not too long. One named after a
 * message that began with a mention has an `@` of its own, which would stand there twice.
 */
export function mentionName(title: string): string {
  const name = title
    .replaceAll("[", "(")
    .replaceAll("]", ")")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^@(?=.)/, "");
  return shortName(name);
}

export const chatMention = (chat: ThreadId, name: string): string => `@[${name}](${SCHEME}${chat})`;

/** The chat an address names; null for any other address. */
export function chatOfAddress(address: string): ThreadId | null {
  if (!address.startsWith(SCHEME)) return null;
  return ThreadId.safeParse(address.slice(SCHEME.length)).data ?? null;
}

export interface NamedInText {
  readonly chat: ThreadId;
  readonly name: string;
}

/** The chats a text names by their links, each once, in its order. */
export function chatsNamedIn(text: string): readonly NamedInText[] {
  const named = new Map<ThreadId, NamedInText>();
  for (const [, name = "", id = ""] of text.matchAll(LINK)) {
    const chat = ThreadId.safeParse(id).data;
    if (chat !== undefined && !named.has(chat)) named.set(chat, { chat, name });
  }
  return [...named.values()];
}

/** The text with each chat's name alone in place of its link. */
export const withNamesAlone = (text: string): string => text.replace(LINK, "@$1");

/** How an agent reads another chat. */
export const READING_A_CHAT =
  "`session://<id>?turns=-5,-1` is the last five turns of one. Leave `turns` out only if you need all of it: a long chat is a million letters.";

/** What an agent is told of the chats a message names: what they are for is in the person's words. */
export const ABOUT_NAMED_CHATS = `Other chats of the person's, named in the message. ${READING_A_CHAT} What the message wants from one, or wants it to know, you hand to its agent: thread_open with \`chat\` and its id; the answer comes back to this chat. A chat only referred to is told nothing.`;

/**
 * A chat's message as it goes out: the chats it names by their names alone, and which they are in a block after it. A
 * command's line stays one, with the links in it.
 */
export function withChatsNamed(message: string): string {
  if (message.trimStart().startsWith("/")) return message;
  return withMentions(
    withNamesAlone(message),
    "omp-app",
    ABOUT_NAMED_CHATS,
    chatsNamedIn(message).map(({ chat, name }) => ({
      title: name,
      uri: `${SCHEME}${chat}`,
      content: `Its id: ${chat}`,
    })),
  );
}

/** A sent message's words with the chats it names (`withChatsNamed`) as links again, for its box and for its drawing. */
export function withChatLinks(text: string, mentions: SentMentions | null): string {
  const chats = new Map<string, string>();
  for (const { title, uri } of mentions?.items ?? []) {
    const chat = uri === undefined ? null : chatOfAddress(uri);
    if (chat !== null) chats.set(`@${title}`, chatMention(chat, title));
  }
  return chats.size === 0 ? text : expandMentions(text, chats);
}

/** The text with each chat it names drawn as one link, `@` and name: a Markdown link leaves the `@` before it out. */
export const chatsAsLinks = (markdown: string): string =>
  markdown.includes("](omp-chat:")
    ? markdown.replace(
        LINK,
        (_, name: string, id: string) =>
          `[@${name.replace(/[\\`*_~<&]/g, "\\$&")}](${SCHEME}${id})`,
      )
    : markdown;

const plain = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * How well a chat's name fits what is typed of it: each word typed begins one of the name's (2), each is somewhere in it
 * (1), or one is not in it (0). Capitals and accents make no difference ("resume" finds "Résumé").
 */
export function fitOfName(name: string, typed: string): 0 | 1 | 2 {
  const said = plain(name);
  const words = plain(typed).split(/\s+/).filter(Boolean);
  if (!words.every((word) => said.includes(word))) return 0;
  const starts = said.split(/[^\p{L}\p{N}]+/u);
  return words.every((word) => starts.some((start) => start.startsWith(word))) ? 2 : 1;
}

/** The chats whose name fits, those it fits best first and otherwise in their order. */
export function fittingNames<Chat>(
  chats: readonly Chat[],
  typed: string,
  nameOf: (chat: Chat) => string,
): readonly Chat[] {
  const fits = chats.map((chat) => ({ chat, fit: fitOfName(nameOf(chat), typed) }));
  return [2, 1].flatMap((fit) => fits.filter((each) => each.fit === fit).map(({ chat }) => chat));
}
