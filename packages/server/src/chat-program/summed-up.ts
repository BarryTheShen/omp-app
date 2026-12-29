/**
 * With how much in it a chat is summed up by itself: as the person set it for omp (`compaction.*` in its settings), whichever
 * program runs the chat. Each step of a chat sends its model all of it, so this is most of what a long chat costs; and a
 * window holds a million tokens by now, many times what a chat needs to go on well.
 */
import { isGroup, type PersonsSettings, settingOf } from "./persons-settings";

/** What stays free of a window for the answer where the person set nothing, and the share of it that does at least. */
const FREE_TOKENS = 16_384;
const FREE_SHARE = 0.15;
/** A chat is summed up here at the latest where the person set nothing, however much its model could hold. */
const LATEST_TOKENS = 690_000;

export interface ModelWindow {
  readonly provider: string;
  readonly id: string;
  /** In tokens. */
  readonly contextWindow: number;
}

/** What the person set: the tokens themselves, a share of the window in percent, or a window to go by in place of its own. */
interface Point {
  readonly tokens?: number;
  readonly percent?: number;
  readonly window?: number;
}

/** A chat with this model is summed up once it holds more tokens than this; null: the person turned that off. */
export function summedUpAt(settings: PersonsSettings, model: ModelWindow): number | null {
  const set = (name: string): unknown => settingOf(settings, `compaction.${name}`);
  if (set("enabled") === false || set("strategy") === "off") return null;
  const { contextWindow } = model;
  const free = numberOf(set("reserveTokens"));
  const percentOfAll = positive(set("thresholdPercent"));
  const own =
    set("modelThresholdsEnabled") === false ? undefined : ofModel(set("modelThresholds"), model);
  const {
    tokens,
    percent,
    window = contextWindow,
  }: Point = own === undefined
    ? { tokens: positive(set("thresholdTokens")), percent: percentOfAll }
    : own.window === undefined
      ? own
      : { ...own, percent: percentOfAll };
  // A chat that may fill its window to the last token would be cut short by its model first.
  if (tokens !== undefined) return tokens < contextWindow ? tokens : usable(contextWindow, free);
  const goesBy = Math.min(contextWindow, window);
  if (percent !== undefined) return Math.floor(goesBy * (Math.min(99, Math.max(1, percent)) / 100));
  return own === undefined ? Math.min(usable(goesBy, free), LATEST_TOKENS) : usable(goesBy, free);
}

/** What of a window a chat may fill. */
function usable(window: number, reserve: number | undefined): number {
  const share = Math.floor(window * FREE_SHARE);
  const free = Math.max(share, reserve ?? FREE_TOKENS);
  const least = Math.max(1, share);
  // What was meant for large windows would leave nothing of a small one.
  const tooMuch = free >= (reserve === undefined ? window - least : window);
  return Math.max(0, window - (tooMuch ? least : Math.max(1, free)));
}

/** What the person set for a model: by its name (`provider/model-id`), else by the longest beginning of it (`…*`). */
function ofModel(thresholds: unknown, { provider, id }: ModelWindow): Point | undefined {
  if (!isGroup(thresholds)) return undefined;
  const name = `${provider}/${id}`;
  let found: { readonly length: number; readonly point: Point } | undefined;
  for (const [key, set] of Object.entries(thresholds)) {
    const whole = key === name;
    if (!whole && !(key.endsWith("*") && name.startsWith(key.slice(0, -1)))) continue;
    const point = pointOf(set);
    if (point === undefined) continue;
    if (whole) return point;
    if (found === undefined || key.length > found.length) found = { length: key.length, point };
  }
  return found?.point;
}

/** `400000`: a window to go by; `"f400000"`: these tokens; `"80%"`. */
function pointOf(set: unknown): Point | undefined {
  if (typeof set === "number") {
    const window = positive(set);
    return window === undefined ? undefined : { window };
  }
  const [, tokens, percent] =
    /^(?:f(\d+)|(\d+(?:\.\d+)?)%)$/i.exec(typeof set === "string" ? set.trim() : "") ?? [];
  if (tokens !== undefined && Number(tokens) > 0) return { tokens: Number(tokens) };
  return percent !== undefined && Number(percent) > 0 && Number(percent) <= 100
    ? { percent: Number(percent) }
    : undefined;
}

const numberOf = (set: unknown): number | undefined =>
  typeof set === "number" && Number.isFinite(set) ? set : undefined;

/** omp has -1 for what is not set. */
const positive = (set: unknown): number | undefined => {
  const value = numberOf(set);
  return value !== undefined && value > 0 ? value : undefined;
};
