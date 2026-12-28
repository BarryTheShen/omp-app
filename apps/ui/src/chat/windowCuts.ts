import type { AppClient } from "@omp-app/client";

/**
 * A tool's output in a chat's windows comes cut to this many bytes (`outputCut`): a closed card shows none of it, and
 * an opened one reads its whole step. Outputs were most of an older window (470-860 KB of 1 MB in a long chat, 35-70 s
 * over a cross-border link, Dec 21). A `!` run shows its output's start and end, so it keeps this much of it in a light
 * window.
 */
const OUTPUT_BYTES = 2 * 1024;
/** A reply's thinking in a chat's windows comes cut to this many characters (`thinkingCut`); an opened block reads it. */
const THINKING_BYTES = 256;

/**
 * What a read of a chat's window asks to leave out until opened, on the web and in the iPhone app: everything a closed
 * row does not show where the server can (`light`); from an older one, tool outputs, thinking and the details only an
 * opened card draws.
 */
export function windowCuts(client: Pick<AppClient, "hasCapability">): {
  readonly outputBytes: number;
  readonly light?: true;
  readonly thinkingBytes?: number;
  readonly detailsCut?: true;
} {
  if (client.hasCapability("host.window-light")) return { outputBytes: OUTPUT_BYTES, light: true };
  return {
    outputBytes: OUTPUT_BYTES,
    ...(client.hasCapability("host.window-thinking-cut") ? { thinkingBytes: THINKING_BYTES } : {}),
    ...(client.hasCapability("host.window-details-cut") ? { detailsCut: true } : {}),
  };
}
