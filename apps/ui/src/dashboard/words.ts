/**
 * The dashboard's words and numbers, shared by the web dashboard and the iPhone app's (`apps/native`): no React, no
 * DOM, only `Intl`.
 */
import type { HarnessInfo, RunningChat, StatsRange } from "@omp-app/contracts";
import { OMP_ID } from "../chat/newChatsOn";
import { begun, clock, moment } from "../clock";
import { OMP } from "../ompName";

export const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});
export const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});
export const whole = new Intl.NumberFormat("en-US");
export const percent = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});

export const requestWords = (count: number): string =>
  count === 1 ? "1 request" : `${whole.format(count)} requests`;

/** Whose chats the statistics count, where chats run on other programs too; null: everyone's. */
export function countedOnly(programs: readonly HarnessInfo[]): string | null {
  const others = programs.filter(({ id }) => id !== OMP_ID).map(({ name }) => name);
  return others.length === 0
    ? null
    : `What was spent counts the chats on ${OMP} alone: the Usage panel of a chat on ${others.join(" or ")} says what that one spent.`;
}

/** What a running chat does, as the dashboard's chat list says it. */
export const STATE_WORDS: Record<RunningChat["state"], string> = {
  working: "Working",
  waiting: "Waiting for you",
  paused: "Paused",
  idle: "Idle",
};

/** The spans of omp's statistics, and what one bar of each covers. */
export const STATS_RANGES: readonly {
  readonly id: StatsRange;
  readonly label: string;
  readonly per: string;
}[] = [
  { id: "24h", label: "24 hours", per: "hour" },
  { id: "7d", label: "7 days", per: "day" },
  { id: "30d", label: "30 days", per: "day" },
];

/** A cost as words: "$12.34", and "under $0.01" for a cost too small to show. */
export function costWords(cost: number): string {
  return cost > 0 && cost < 0.005 ? "under $0.01" : dollars.format(cost);
}

/**
 * A tick of a cost axis whose highest bar is `highest`: cents, or as many places as that bar needs so the ticks do not
 * all read "$0.00" ("$0.0004"), at most six.
 */
export function axisCost(cost: number, highest: number): string {
  const places = highest > 0 ? Math.min(6, Math.max(2, Math.ceil(-Math.log10(highest)) + 1)) : 2;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cost === 0 ? 0 : 2,
    maximumFractionDigits: places,
  }).format(cost);
}

/** Milliseconds as "1.4 s" or "850 ms"; "none" with no request. */
export function durationWords(ms: number | null): string {
  if (ms === null) return "none";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

/**
 * A bucket's start as the chart names it: the hour for 24 hours, with its day where that is not today, else the day. omp counts days from midnight UTC (its
 * day buckets are whole multiples of a day since 1970), so a day is named in UTC: in local time a day west of Greenwich
 * would read as the day before.
 */
export function bucketWords(at: number, range: StatsRange): string {
  return range === "24h"
    ? moment(at)
    : new Date(at).toLocaleDateString("en", {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      });
}

/** The same under the chart, where the first says the day for those after it. */
export const axisWords = (at: number, index: number, range: StatsRange): string =>
  index > 0 && range === "24h" ? clock(at) : begun(bucketWords(at, range));
