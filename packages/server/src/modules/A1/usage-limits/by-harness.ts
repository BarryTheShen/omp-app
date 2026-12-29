/**
 * The usage limits by whose accounts they are of: omp's, and those of each other harness that can read its own
 * (`Harness.limits`). A harness has sign-ins of its own, so its windows are counted apart from omp's, each under its
 * `meter`; but for those of the one account that omp is signed in to as well: they are one window, which the chats of both
 * fill.
 */
import type { HarnessLimits, UsageLimitsResult } from "@omp-app/contracts";
import type { UsageAccount, UsageLimitStoreService } from "./usage-limits";

/** One fresh reading, its providers by their meters, and whose it is; undefined for omp's. */
export type MeteredReading = (reading: UsageLimitsResult, harness: string | undefined) => void;

type Counted = { readonly providerId: string };

export class LimitsByHarness {
  readonly #omp: UsageLimitStoreService;
  readonly #others: ReadonlyMap<string, UsageLimitStoreService>;

  constructor(omp: UsageLimitStoreService, others: ReadonlyMap<string, UsageLimitStoreService>) {
    this.#omp = omp;
    this.#others = others;
  }

  /** Whether the limits of this harness's accounts are read at all. */
  reads(harness: string | undefined): boolean {
    return harness === undefined || this.#others.has(harness);
  }

  /** What a provider's windows are counted under, for the chats of this harness. */
  meter(harness: string | undefined, providerId: string): string {
    return harness === undefined || this.#isOmpsToo(harness, providerId)
      ? providerId
      : `${harness}/${providerId}`;
  }

  /** Whether a reading of this harness's accounts speaks of what is counted under this meter. */
  covers(harness: string | undefined, meter: string): boolean {
    return harness === undefined
      ? ![...this.#others.keys()].some((id) => meter.startsWith(`${id}/`))
      : meter.startsWith(`${harness}/`);
  }

  /** Of what is counted by meters, what is of this harness's accounts, by its providers' own ids. */
  of<Each extends Counted>(harness: string | undefined, counted: readonly Each[]): Each[] {
    return counted.flatMap((each) => {
      if (this.covers(harness, each.providerId))
        return harness === undefined
          ? [each]
          : [{ ...each, providerId: each.providerId.slice(harness.length + 1) }];
      return harness !== undefined && this.#isOmpsToo(harness, each.providerId) ? [each] : [];
    });
  }

  /** Each fresh reading of any of them. */
  subscribe(listener: MeteredReading): () => void {
    const stops = [
      this.#omp.subscribe((reading) => listener(reading, undefined)),
      ...[...this.#others].map(([harness, store]) =>
        store.subscribe((reading) => {
          if (reading.state !== "ready") return;
          const apart = reading.providers.filter(
            ({ providerId }) => !this.#isOmpsToo(harness, providerId),
          );
          const providers = apart.map((provider) => ({
            ...provider,
            providerId: this.meter(harness, provider.providerId),
          }));
          listener({ ...reading, providers }, harness);
        }),
      ),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }

  /** The limits of every other harness's accounts. */
  others(): Promise<HarnessLimits[]> {
    return Promise.all(
      [...this.#others].map(async ([harness, store]) => this.#told(harness, await store.read())),
    );
  }

  /** The same after each fresh reading of one of them. */
  subscribeOthers(listener: (limits: HarnessLimits) => void): () => void {
    const stops = [...this.#others].map(([harness, store]) =>
      store.subscribe((reading) => listener(this.#told(harness, reading))),
    );
    return () => {
      for (const stop of stops) stop();
    };
  }

  /** Reads them by themselves from now on, another harness's only while a chat of it runs. */
  watch(runs: (harness: string) => boolean): void {
    this.#omp.watch();
    for (const [harness, store] of this.#others) store.watch(() => runs(harness));
  }

  dispose(): void {
    for (const store of [this.#omp, ...this.#others.values()]) store.dispose();
  }

  #told(harness: string, result: UsageLimitsResult): HarnessLimits {
    const providers = result.state === "ready" ? result.providers : [];
    const ompsToo = providers
      .map(({ providerId }) => providerId)
      .filter((providerId) => this.#isOmpsToo(harness, providerId));
    return { harness, result, ompsToo };
  }

  /** Both are signed in to this provider with one account, and it is the same. */
  #isOmpsToo(harness: string, providerId: string): boolean {
    const [omps, ...moreOfOmps] = this.#omp.accountsOf(providerId);
    const [its, ...more] = this.#others.get(harness)?.accountsOf(providerId) ?? [];
    return (
      omps !== undefined &&
      its !== undefined &&
      moreOfOmps.length + more.length === 0 &&
      isSame(omps, its)
    );
  }
}

/**
 * By what both say of it: one account of a firm has several people in it, each with limits of their own. Nothing said by both: taken
 * for two, as a window counted twice does less harm than two counted as one.
 */
function isSame(a: UsageAccount, b: UsageAccount): boolean {
  const both = (["accountId", "email"] as const).filter(
    (part) => a[part] !== undefined && b[part] !== undefined,
  );
  return both.length > 0 && both.every((part) => a[part] === b[part]);
}
