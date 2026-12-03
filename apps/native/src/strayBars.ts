/**
 * A diagnostic while a scroll bar shows in the middle of the screen (2026-12-02, on a chat and on the Dashboard, at a
 * different place each time): once a second while the app is in front, the native probe lists vertical scroll bars
 * shown away from the screen's right edge; each new one goes to the server's log as a `stray-bar` trace, with the bar,
 * its scroll view's frame, content size and offset, and the views around it (at most 20 a launch). Found 2026-12-03:
 * the safe-area inset iOS adds to a bar (`automaticallyAdjustsScrollIndicatorInsets`, now off on every scroll view).
 * Kept until a week of use shows no new trace, then taken out with `modules/scroll-probe`.
 */
import type { AppClient } from "@omp-app/client";
import { AppPort } from "@omp-app/contracts";
import { useEffect } from "react";
import { AppState } from "react-native";
import { ScrollProbe, type StrayIndicator } from "../modules/scroll-probe";

const EVERY_MS = 1000;
const MOST = 20;

/** A view's class name (and id) as a trace tag: lowercase letters, digits and dashes. */
const tagOf = (name: string): string =>
  `v-${name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")}`.slice(0, 64);

const round = (value: number | undefined): number => Math.round(Math.abs(value ?? 0));

export function useStrayBars(client: AppClient): void {
  useEffect(() => {
    let told = 0;
    let last = "";
    let busy = false;
    const look = () => {
      if (busy || told >= MOST || AppState.currentState !== "active") return;
      busy = true;
      ScrollProbe.strayIndicators()
        .then((found: StrayIndicator[]) => {
          const first = found[0];
          if (first === undefined) return;
          const key = found.map((each) => each.bar.map(Math.round).join(",")).join(";");
          if (key === last) return;
          last = key;
          told += 1;
          void client
            .port(AppPort)
            .reportClientTrace({
              marks: {
                bar_x: round(first.bar[0]),
                bar_y: round(first.bar[1]),
                bar_h: round(first.bar[3]),
                scroll_x: round(first.scroll[0]),
                scroll_y: round(first.scroll[1]),
                scroll_w: round(first.scroll[2]),
                scroll_h: round(first.scroll[3]),
                content_w: round(first.content[0]),
                content_h: round(first.content[1]),
                offset_x: round(first.offset[0]),
                offset_y: round(first.offset[1]),
                window_w: round(first.window[0]),
                found: found.length,
              },
              gaps: [],
              supported: [
                "stray-bar",
                "native",
                ...((first.offset[0] ?? 0) < 0 ? ["offset-x-negative"] : []),
                ...((first.scroll[0] ?? 0) < 0 ? ["scroll-x-negative"] : []),
                ...first.path.map(tagOf),
              ].slice(0, 100),
            })
            .catch(() => undefined);
        })
        .catch(() => undefined)
        .finally(() => {
          busy = false;
        });
    };
    const timer = setInterval(look, EVERY_MS);
    return () => clearInterval(timer);
  }, [client]);
}
