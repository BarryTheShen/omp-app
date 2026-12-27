/**
 * Looks at the screen once it stands still, and tells the server what does not fit on it (`misfits.ts`): what is wrong,
 * where by the app's own names and by how much, never the words; each place once a day, as the web page does. The person
 * found each of these on their own phone, with their own long names, big numbers and large type; the simulator's flows
 * run with this too, so each of them checks its screens (`scripts/sim-check.ts`, "Does not fit").
 *
 * It takes nothing from the person: a look a second after the last finger, at most every few seconds and only where
 * something was touched or half a minute went by, 4 ms at a time, and none in the background.
 */
import type { AppClient } from "@omp-app/client";
import { File, Paths } from "expo-file-system";
import { type ComponentRef, useEffect, useRef, useState } from "react";
import { AppState, Dimensions, PixelRatio, StyleSheet, Text, View } from "react-native";
import { Finds, nameOf } from "../../ui/src/perf/misfitsTold";
import { type Misfit, misfits, type Suspect } from "./misfits";
import { screenOf } from "./screenParts";
import { lastTouch } from "./smoothness";

const STILL_MS = 1_000;
const EVERY_MS = 5_000;
/** Without a touch, what comes from the server may still change the screen. */
const UNTOUCHED_MS = 30_000;
/** The longest one piece of a look holds the app. */
const SLICE_MS = 4;
/** Words measured before are not measured again; this many are kept. */
const MOST_WIDTHS = 500;

interface Asked {
  readonly key: string;
  readonly suspect: Suspect;
}
const keyOf = ({ words, look }: Suspect): string => JSON.stringify([words, look]);

const kept = () => new File(Paths.document, "misfits-told.json");
const told = {
  read: (): string | null => {
    const file = kept();
    return file.exists ? file.textSync() : null;
  },
  write: (places: string): void => {
    try {
      kept().write(places);
    } catch {
      // Not kept on the phone: told again after the next start.
    }
  },
};

/** Asks how wide each of these words is with room for all of them. */
type Measure = (
  asked: readonly Asked[],
  done: (widths: ReadonlyMap<string, number>) => void,
) => void;

/** The looks while the app is connected to a server, from `here`, a view of the app's; until the answer is called. */
function watchMisfits(client: AppClient, here: () => unknown, measure: Measure): () => void {
  const finds = new Finds<Misfit>(told);
  const widths = new Map<string, number>();
  let scale = PixelRatio.getFontScale();
  let looked = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Counts up with each look: what an older one still brings is let go. */
  let turn = 0;
  const lookIn = (ms: number): void => {
    clearTimeout(timer);
    timer = setTimeout(look, ms);
  };

  function look(): void {
    turn += 1;
    const mine = turn;
    const began = performance.now();
    const touched = lastTouch();
    const screen = screenOf(here());
    if (began - touched < STILL_MS) {
      finds.forget();
      lookIn(STILL_MS);
    } else if (
      screen === null ||
      (!finds.wantsSecond && touched < looked && began - looked < UNTOUCHED_MS)
    ) {
      lookIn(EVERY_MS);
    } else {
      looked = began;
      if (PixelRatio.getFontScale() !== scale) widths.clear();
      scale = PixelRatio.getFontScale();
      goOn(misfits(screen, Dimensions.get("window"), scale), began, mine);
    }
  }

  /** A piece of the look, and the rest of it once the app had its turn. */
  function goOn(steps: ReturnType<typeof misfits>, began: number, mine: number): void {
    if (turn !== mine) return;
    // A finger came while it looked: what was read is of two different screens.
    if (lastTouch() > began) {
      finds.forget();
      lookIn(STILL_MS);
      return;
    }
    const until = performance.now() + SLICE_MS;
    do {
      const step = steps.next();
      if (step.done === true) {
        judge(step.value.found, step.value.suspects, mine);
        return;
      }
    } while (performance.now() < until);
    timer = setTimeout(() => goOn(steps, began, mine), 0);
  }

  function judge(found: readonly Misfit[], suspects: readonly Suspect[], mine: number): void {
    const conclude = (): void => {
      if (turn !== mine) return;
      tell([
        ...found,
        ...suspects.flatMap((one) => {
          const whole = widths.get(keyOf(one));
          return whole === undefined ? [] : (one.judge(whole) ?? []);
        }),
      ]);
    };
    const unknown = new Map(suspects.map((suspect) => [keyOf(suspect), suspect] as const));
    for (const key of unknown.keys()) if (widths.has(key)) unknown.delete(key);
    if (unknown.size === 0) {
      conclude();
      return;
    }
    // Should no answer come (the app was put away meanwhile), the looks go on all the same.
    lookIn(EVERY_MS);
    measure(
      Array.from(unknown, ([key, suspect]) => ({ key, suspect })),
      (measured) => {
        if (widths.size > MOST_WIDTHS) widths.clear();
        for (const [key, width] of measured) widths.set(key, width);
        conclude();
      },
    );
  }

  function tell(found: readonly Misfit[]): void {
    const news = finds.seen(found);
    for (const one of news ?? [])
      client.noteEvent({ type: "misfit", name: nameOf(one), px: one.px }, performance.now());
    lookIn(news === null ? STILL_MS : EVERY_MS);
  }

  const front = AppState.addEventListener("change", (state) => {
    turn += 1;
    clearTimeout(timer);
    finds.forget();
    if (state === "active") lookIn(STILL_MS);
  });
  lookIn(STILL_MS);
  return () => {
    turn += 1;
    clearTimeout(timer);
    front.remove();
  };
}

/** Where words are set once more to see how wide they are: nobody sees it, no screen reader reads it. */
export function MisfitWatch({ client }: { client: AppClient }) {
  const here = useRef<ComponentRef<typeof View>>(null);
  const [asked, setAsked] = useState<{ readonly turn: number; readonly words: readonly Asked[] }>({
    turn: 0,
    words: [],
  });
  const measured = useRef<(key: string, width: number) => void>(() => undefined);
  useEffect(
    () =>
      watchMisfits(
        client,
        () => here.current,
        (these, done) => {
          const widths = new Map<string, number>();
          measured.current = (key, width) => {
            widths.set(key, width);
            if (widths.size < these.length) return;
            measured.current = () => undefined;
            setAsked(({ turn }) => ({ turn, words: [] }));
            done(widths);
          };
          // Set anew each time: words that were left standing would not say again how wide they are.
          setAsked(({ turn }) => ({ turn: turn + 1, words: these }));
        },
      ),
    [client],
  );
  return (
    <View
      ref={here}
      style={styles.away}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {asked.words.map(({ key, suspect: { words, look } }) => (
        <Text
          key={`${asked.turn} ${key}`}
          style={[look.style, styles.whole]}
          allowFontScaling={look.scales}
          {...(look.mostScale === undefined ? {} : { maxFontSizeMultiplier: look.mostScale })}
          onLayout={({ nativeEvent }) => measured.current(key, nativeEvent.layout.width)}
        >
          {words}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  // As wide as any words are: nothing in it wraps.
  away: { position: "absolute", top: 0, left: 0, width: 20_000, opacity: 0 },
  whole: { alignSelf: "flex-start" },
});
