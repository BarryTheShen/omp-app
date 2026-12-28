import { isUiTree, type UiTree } from "@omp-app/visuals";
import type { CardRun } from "./sandbox";

/** A card the reader set something in: its program, which holds what was set, and what it last drew. */
export interface UsedCard {
  readonly run: CardRun;
  tree: UiTree;
}

/** How many such cards out of sight keep their programs; each is a worker. */
const KEPT = 6;

/**
 * The cards the reader used that the page no longer draws (scrolled away, another chat), by where they stand: a card
 * drawn again there goes on with its own program, so its fields and sliders are as they were left.
 */
export class UsedCards {
  readonly #cards = new Map<string, UsedCard>();

  tree(key: string): UiTree | undefined {
    return this.#cards.get(key)?.tree;
  }

  keep(key: string, card: UsedCard): void {
    this.#end(key);
    this.#cards.set(key, card);
    card.run.hear((reply) => {
      if (reply.kind === "tree" && isUiTree(reply.tree)) card.tree = reply.tree;
      else if (reply.kind !== "effect") this.#end(key);
    });
    const [oldest] = this.#cards.keys();
    if (this.#cards.size > KEPT && oldest !== undefined) this.#end(oldest);
  }

  /** Hands the card back to its place; the caller hears its program from now on. */
  take(key: string): UsedCard | undefined {
    const card = this.#cards.get(key);
    this.#cards.delete(key);
    return card;
  }

  #end(key: string): void {
    this.take(key)?.run.stop();
  }
}

export const usedCards = new UsedCards();
