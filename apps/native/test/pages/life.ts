/** A page's life on its device: its client and line, what it does as itself, and its end. */
import { type AppClient, createAppClient } from "@omp-app/client";
import type { CapabilityKey } from "@omp-app/contracts";
import { files } from "../fakeFiles";
import { type Clock, whose } from "./clock";
import { over } from "./own";
import { type Far, Line, type Way } from "./place";

export abstract class Life<World extends Far & { readonly clock: Clock }> {
  readonly way: Way = { off: false, slow: false, still: false };
  client!: AppClient;
  hidden = false;
  /** What failed, in the app's words: the person was told. */
  readonly told: string[] = [];
  /** Which run of the page this is. */
  run = 0;
  #lines: Line[] = [];

  constructor(
    readonly world: World,
    readonly name: string,
    readonly capabilities: readonly CapabilityKey[],
    /** Whose copies it has: another window of a browser has the same. */
    readonly device = name,
  ) {}

  protected get owner(): string {
    return `${this.device}#${this.name === this.device ? "" : `${this.name} `}${this.run}`;
  }
  /** Runs something as this page. */
  as<T>(run: () => T): T {
    return whose.run(this.owner, run);
  }

  readonly fails = (failure: unknown): void => {
    this.told.push(failure instanceof Error ? failure.message : String(failure));
  };

  get line(): Line | undefined {
    return this.#lines.findLast(({ readyState }) => readyState === 1);
  }
  /** What stood still goes on. */
  goesOn(): void {
    for (const line of this.#lines) line.goesOn();
  }
  /** Every line it has is lost, one it opened beside a silent one too. */
  loses(): void {
    for (const line of this.#lines) line.cut(0, 0);
  }

  starts(): void {
    this.as(() => {
      this.#lines = [];
      this.client = createAppClient({
        url: "ws://place/ws",
        clientName: "test",
        clientVersion: "1",
        knownCapabilities: this.capabilities,
        webSocketFactory: () => {
          const line = new Line(this.world, this.way);
          this.#lines.push(line);
          return line;
        },
      });
      this.begins();
    });
  }
  protected abstract begins(): void;
  /** What it shows goes. */
  protected abstract closes(): void;

  /** Its connection goes with it. */
  protected letsGo(): void {
    this.client.dispose();
  }

  /** The device ends it at once: nothing it does after this reaches the server or what it keeps. */
  ends(): void {
    const { owner } = this;
    over.add(owner);
    const kept = new Map(files);
    this.line?.cut(0, 0);
    this.as(() => {
      this.closes();
      this.letsGo();
    });
    files.clear();
    for (const [key, text] of kept) files.set(key, text);
    this.world.clock.leaves(owner);
    this.run += 1;
  }
}
