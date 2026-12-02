/**
 * Settings → App → Look on the phone, as the web app's (`AppPage.tsx` Look): light or dark (or the system's), the theme
 * each shows, the style the app is drawn in, and whether runs of tool calls are grouped, all written to the look every
 * device shares (`AppLookStore`). A theme picked here shows at once: the app reloads in it and opens this page again
 * (`useThemeSync`); a style or the grouping shows without a reload (`lookPrefs.ts`).
 */
import type { AppClient } from "@omp-app/client";
import { type AppLook, AppLookStore, type AppLookValues } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { ActionSheetIOS, Pressable, StyleSheet, Switch, Text } from "react-native";
import { follow } from "../../../../ui/src/follow";
import { STYLES } from "../../../../ui/src/theme/style";
import { THEMES } from "../../../../ui/src/theme/themes";
import { Icon } from "../../chrome";
import { colors } from "../../theme";
import { Section } from "../../UsageTab";
import { lookChangeAsked } from "../../useThemeSync";
import { failureWords, Line } from "./kit";

const MODES = [
  { value: "system", label: "Match the iPhone" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

type Mode = (typeof MODES)[number]["value"];

const nameOf = (id: string | undefined, fallback: string): string =>
  THEMES.find((theme) => theme.id === (id ?? fallback))?.name ?? id ?? fallback;

/** Picks one of `labels` in an action sheet; `then` gets its index. */
function pick(title: string, labels: readonly string[], then: (index: number) => void): void {
  ActionSheetIOS.showActionSheetWithOptions(
    { title, options: [...labels, "Cancel"], cancelButtonIndex: labels.length },
    (index) => {
      if (index < labels.length) then(index);
    },
  );
}

export function LookPart({ client }: { client: AppClient }) {
  const [look, setLook] = useState<AppLook | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const stop = follow(client.subscribe(AppLookStore, "changed"), setLook);
    client
      .port(AppLookStore)
      .read({})
      .then(setLook, (failure: unknown) => setProblem(failureWords(failure)));
    return stop;
  }, [client]);

  /** Writes the look with `change`, read again once if another device changed it meanwhile. */
  const change = async (patch: Partial<AppLookValues>): Promise<void> => {
    setProblem(null);
    lookChangeAsked();
    const write = (from: AppLook) =>
      client
        .port(AppLookStore)
        .set({ look: { ...from.look, ...patch }, expectedRevision: from.revision });
    try {
      const now = look ?? (await client.port(AppLookStore).read({}));
      setLook(await write(now).catch(async () => write(await client.port(AppLookStore).read({}))));
    } catch (failure) {
      setProblem(`Not changed: ${failureWords(failure)}`);
    }
  };

  const values = look?.look ?? {};
  const mode: Mode = values.themeMode ?? "dark";
  const light = THEMES.filter((theme) => theme.mode === "light");
  const dark = THEMES.filter((theme) => theme.mode === "dark");
  const rows = [
    {
      title: "Light or dark",
      value: MODES.find((each) => each.value === mode)?.label ?? mode,
      choose: () =>
        pick(
          "Light or dark",
          MODES.map((each) => each.label),
          (index) => void change({ themeMode: MODES[index]?.value }),
        ),
    },
    {
      title: "Light theme",
      value: nameOf(values.themeLight, "tern-light"),
      choose: () =>
        pick(
          "Light theme",
          light.map((theme) => theme.name),
          (index) => void change({ themeLight: light[index]?.id }),
        ),
    },
    {
      title: "Dark theme",
      value: nameOf(values.themeDark, "tern-dark"),
      choose: () =>
        pick(
          "Dark theme",
          dark.map((theme) => theme.name),
          (index) => void change({ themeDark: dark[index]?.id }),
        ),
    },
    {
      title: "Style",
      value: STYLES.find((style) => style.id === (values.style ?? "tern"))?.name ?? "Tern",
      choose: () =>
        pick(
          "Style",
          STYLES.map((style) => `${style.name}: ${style.words}`),
          (index) => void change({ style: STYLES[index]?.id }),
        ),
    },
  ];
  return (
    <Section title="Look">
      {rows.map((row) => (
        <Pressable
          key={row.title}
          accessibilityRole="button"
          accessibilityLabel={`${row.title}: ${row.value}`}
          disabled={look === null}
          onPress={row.choose}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <Line title={row.title}>
            <Text style={styles.value}>{row.value}</Text>
            <Icon name="chevron.up.chevron.down" size={12} color={colors.muted} />
          </Line>
        </Pressable>
      ))}
      <Line
        title="Group tool calls"
        detail="Two or more tool calls in a row show as one card, with omp's short lines between them. Tap it to see each call."
      >
        <Switch
          accessibilityLabel="Group tool calls"
          value={values.groupTools ?? true}
          disabled={look === null}
          onValueChange={(next) => void change({ groupTools: next })}
        />
      </Line>
      <Text style={styles.note}>
        The look every device shares: a change here shows on your other devices too. The app reloads
        in a new theme and comes back to this page.
      </Text>
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
    </Section>
  );
}

const styles = StyleSheet.create({
  row: { borderRadius: 10 },
  pressed: { backgroundColor: colors.surface },
  value: { color: colors.muted, fontSize: 15 },
  note: { color: colors.muted, fontSize: 13, marginTop: 4 },
  problem: { color: colors.danger, fontSize: 13, marginTop: 4 },
});
