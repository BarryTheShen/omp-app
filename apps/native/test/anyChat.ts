/** Chats made by chance for the whole list (`wholeList.ts`), the same one for the same seed. */
import type { Row } from "./wholeList";

export interface ChatRow extends Row {
  readonly kind: "message" | "answer" | "tools";
}

/** From 0 to 1, by chance. */
function numbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function anyChat(seed: number) {
  const random = numbers(seed);
  /** From `least` to `most`, both included. */
  const some = (least: number, most: number) => least + Math.floor(random() * (most - least + 1));
  const chance = (share: number) => random() < share;
  const heights = new Map<string, number>();
  const heightOf = (key: string) => heights.get(key) ?? 0;
  /** New rows, from a line to a long answer: until it is drawn, each counts as high as its kind mostly is. */
  const rows = (count: number) =>
    Array.from({ length: count }, (): ChatRow => {
      const kind = (["message", "answer", "tools"] as const)[some(0, 2)] ?? "tools";
      const key = `${kind} ${heights.size}`;
      const long = kind !== "tools" && chance(0.3);
      heights.set(key, long ? some(500, 1_600) : some(40, kind === "tools" ? 60 : 160));
      return { key, kind };
    });
  const grows = (key: string, by: number) => heights.set(key, Math.max(20, heightOf(key) + by));
  return { some, chance, rows, heightOf, grows };
}
