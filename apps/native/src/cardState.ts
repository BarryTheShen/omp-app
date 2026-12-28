/**
 * What is picked and written in a chat's question card (`Questions.tsx`) until it is answered: kept apart from the card,
 * which goes as soon as another chat is opened, and on the phone, as iOS may end the app before the answer is sent.
 */
import type { HostDialogRequest } from "@omp-app/contracts/chat-host";
import { File, Paths } from "expo-file-system";
import { createContext, useContext, useRef, useState } from "react";
import type { Chosen } from "../../ui/src/chat/asks";

/** The cards kept; the one changed longest ago goes first. */
const KEPT = 20;
/** Typing is written to the phone at most this often. */
const WRITE_MS = 300;
const file = () => new File(Paths.document, "question-cards.json");

type Fields = Record<string, unknown>;
interface Card {
  /** Never written to the phone's files. */
  readonly secret?: boolean;
  readonly fields: Fields;
}
/** By card, the newest last. Null until read. */
let cards: Map<string, Card> | null = null;
/** A write waits already. */
let writing = false;

function all(): Map<string, Card> {
  if (cards !== null) return cards;
  try {
    const on = file();
    cards = new Map(on.exists ? (JSON.parse(on.textSync()) as [string, Card][]) : []);
  } catch {
    // Not readable: the cards begin empty.
    cards = new Map();
  }
  return cards;
}

function writeSoon(): void {
  if (writing) return;
  writing = true;
  setTimeout(() => {
    writing = false;
    try {
      void file().write(JSON.stringify([...all()].filter(([, card]) => card.secret !== true)));
    } catch {
      // Kept for this run of the app only.
    }
  }, WRITE_MS);
}

/**
 * A card's name: its chat, the question's id there, and what it asks, as a chat's omp numbers its questions from 1 again
 * each time it starts.
 */
export function cardName(chat: string, request: HostDialogRequest): string {
  const asked = JSON.stringify([request.method, request.params]);
  let hash = 5381;
  for (let at = 0; at < asked.length; at++) hash = ((hash * 33) ^ asked.charCodeAt(at)) >>> 0;
  return `${chat}:${request.id}:${hash.toString(36)}`;
}

export const keptField = (card: string, field: string): unknown => all().get(card)?.fields[field];

/** Keeps a field of a card; `secret`: what is typed may be a key or a code, and stays off the phone's files. */
export function keepField(card: string, field: string, value: unknown, secret = false): void {
  const kept = all();
  const was = kept.get(card);
  kept.delete(card);
  kept.set(card, { ...(secret ? { secret } : {}), fields: { ...was?.fields, [field]: value } });
  for (const oldest of [...kept.keys()].slice(0, -KEPT)) kept.delete(oldest);
  writeSoon();
}

/** A question's answer as its card keeps it: what was typed stays while Other… is not chosen. */
export interface KeptChosen extends Chosen {
  readonly own?: string | undefined;
}

/**
 * Other… chosen (`on`) or let go of, with the options that are picked then. A tap on an option beside the field took the
 * words typed into it away for good.
 */
export function withOther(now: KeptChosen, on: boolean, picked: readonly string[]): KeptChosen {
  const own = now.typed ?? now.own;
  return { ...now, picked, typed: on ? (own ?? "") : undefined, own };
}

/** The card was answered. */
export function forgetCard(card: string): void {
  if (all().delete(card)) writeSoon();
}

/** The card drawn under it (`cardName`), for its fields. */
export const CardContext = createContext("");

/** `useState` for a field of the question card around it, which begins with what was kept of it. */
export function useCardField<T>(
  field: string,
  initial: () => T,
  secret = false,
): readonly [T, (next: (now: T) => T) => void] {
  const card = useContext(CardContext);
  const [value, setValue] = useState<T>(
    () => (keptField(card, field) as T | undefined) ?? initial(),
  );
  // Changed more than once before the card is drawn again, each change goes on from the one before.
  const now = useRef(value);
  return [
    value,
    (next) => {
      now.current = next(now.current);
      keepField(card, field, now.current, secret);
      setValue(now.current);
    },
  ] as const;
}

/** Forgets what was read this launch, for tests. */
export function forgetReadCards(): void {
  cards = null;
}
