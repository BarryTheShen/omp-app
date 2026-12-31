/**
 * The chats `@` offers in a message box, for the web and the iPhone app (no DOM): the persistent agents and the chats of
 * the list, which the app knows, and the others whose name fits what is typed, which the server finds.
 */
import type { AppClient } from "@omp-app/client";
import {
  chatMention,
  type FoundByName,
  fittingNames,
  mentionName,
  type SessionFile,
  SessionFileStore,
  type ThreadId,
} from "@omp-app/contracts";
import { useEffect, useMemo, useState } from "react";
import { titleOf } from "../sidebar/title";
import { agentsNow } from "../standing/persistentChats";
import { type BoxState, replaceTrigger, type Trigger } from "./triggers";

/** How long typing pauses before the server is asked. */
const PAUSE_MS = 120;
/** At most this many chats of the list, and as many the server finds besides: files stand between them. */
export const CHATS_OFFERED = 5;

export interface ChatToMention {
  readonly id: ThreadId;
  readonly name: string;
  readonly agent: boolean;
}

/** What a chat's row says it is. */
export const chatKind = (chat: ChatToMention): string => (chat.agent ? "Persistent agent" : "Chat");

let listed: readonly SessionFile[] = [];
/** The chats the app's list has now, the latest first: `@` offers them with no wait. */
export function noteListed(sessions: readonly SessionFile[]): void {
  listed = sessions;
}

export interface OfferedChats {
  /** The agents, then the chats of the list: over the files. */
  readonly first: readonly ChatToMention[];
  /** What the server found besides, under everything else: a row that came later moves none from under the finger. */
  readonly more: readonly ChatToMention[];
}
const NONE: OfferedChats = { first: [], more: [] };

/**
 * The rows for what is typed, the best fits of each kind first; never `to` itself. With nothing typed the agents alone,
 * as the files are what a bare `@` was for.
 */
export function offeredChats(
  known: { readonly agents: readonly FoundByName[]; readonly listed: readonly FoundByName[] },
  found: readonly FoundByName[],
  typed: string,
  to: ThreadId | null,
): OfferedChats {
  const shown = new Set<ThreadId | null>([to]);
  const rows = (
    chats: readonly FoundByName[],
    agent: boolean,
    most = chats.length,
  ): readonly ChatToMention[] =>
    fittingNames(
      chats.filter(({ id }) => !shown.has(id)),
      typed,
      ({ name }) => name,
    )
      .slice(0, most)
      .map(({ id, name }) => {
        shown.add(id);
        return { id, name, agent };
      });
  const agents = rows(known.agents, true);
  if (typed === "") return { first: agents, more: [] };
  const chats = rows(known.listed, false, CHATS_OFFERED);
  return { first: [...agents, ...chats], more: rows(found, false, CHATS_OFFERED) };
}

const named = (sessions: readonly SessionFile[]): readonly FoundByName[] =>
  sessions.map((session) => ({ id: session.id, name: titleOf(session) }));

/**
 * The chats for a mention that is being typed: `typed` is what stands after its `@` (null: none is being typed), `to` the
 * chat that gets the message, `offered` false in a box whose words nobody reads the names in. `answered`: the server has
 * said what it finds for what is typed now.
 */
export function useChatsToMention(
  client: AppClient,
  typed: string | null,
  to: ThreadId | null,
  offered: boolean,
): OfferedChats & { readonly answered: boolean } {
  const words = offered && typed !== null ? typed.trim() : null;
  const open = words !== null;
  // As they are when the menu opens: followed, each turn of an agent would draw every box again.
  const known = useMemo(
    () =>
      open
        ? {
            agents: named(
              agentsNow().flatMap(({ session }) => (session === null ? [] : [session])),
            ),
            listed: named(listed),
          }
        : { agents: [], listed: [] },
    [open],
  );
  const [answer, setAnswer] = useState<{
    readonly typed: string;
    readonly chats: readonly FoundByName[];
  } | null>(null);
  if (!open && answer !== null) setAnswer(null);
  const asks = open && words !== "" && client.hasCapability("host.sessions-by-name");
  useEffect(() => {
    if (!asks) return;
    let alive = true;
    const soon = setTimeout(() => {
      // Those known here are among what it finds: asked for besides, they leave room for the others.
      const { first } = offeredChats(known, [], words, to);
      client
        .port(SessionFileStore)
        .named({
          typed: words.slice(0, 200),
          limit: Math.min(50, known.agents.length + first.length + CHATS_OFFERED + 1),
        })
        .then(
          ({ chats }) => alive && setAnswer({ typed: words, chats }),
          () => alive && setAnswer((before) => ({ typed: words, chats: before?.chats ?? [] })),
        );
    }, PAUSE_MS);
    return () => {
      alive = false;
      clearTimeout(soon);
    };
  }, [client, asks, words, known, to]);
  const rows = useMemo(
    () => (words === null ? NONE : offeredChats(known, answer?.chats ?? [], words, to)),
    [known, answer, words, to],
  );
  return { ...rows, answered: !asks || answer?.typed === words };
}

/**
 * The box with a chat's mention in place of what was typed of it, as a link the box shows by its name
 * (`shortenMentions`). `taken`: the labels the box holds; two chats of one name are told apart in it.
 */
export function mentionChat(
  text: string,
  trigger: Trigger,
  { id, name }: ChatToMention,
  taken: ReadonlyMap<string, string>,
): BoxState {
  const plain = mentionName(name);
  const link = chatMention(id, plain);
  const other = taken.get(`@${plain}`);
  const own =
    other === undefined || other === link ? link : chatMention(id, `${plain} (${id.slice(-4)})`);
  return replaceTrigger(text, trigger, `${own} `);
}
