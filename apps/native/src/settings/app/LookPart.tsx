/**
 * Settings → App → Look on the phone, as the web app's Look (`StylePicker`, `ThemeGallery`): a sample of the chat in the
 * style it is drawn in; light or dark (or the iPhone's); every style as a card with its whole description and a small
 * sample drawn in it; every theme as a small picture of the app in its own colours, dark and light apart; and whether
 * runs of tool calls are grouped. A tap takes it, written to the look every device shares (`AppLookStore`). A style or
 * the grouping shows at once (`lookPrefs.ts`); a theme reloads the app in it and opens this page again (`useThemeSync`).
 */

import type { AppClient } from "@omp-app/client";
import { type AppLook, AppLookStore, type AppLookValues } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { follow } from "../../../../ui/src/follow";
import { PALETTES } from "../../../../ui/src/theme/palettes";
import { STYLES } from "../../../../ui/src/theme/style";
import { THEMES, type ThemeInfo } from "../../../../ui/src/theme/themes";
import { AppSwitch } from "../../AppSwitch";
import { Icon } from "../../chrome";
import { Fold } from "../../Fold";
import { styleLook } from "../../styleLook";
import { colors } from "../../theme";
import { Section } from "../../UsageTab";
import { lookChangeAsked } from "../../useThemeSync";
import { failureWords, Line, Segments } from "./kit";
import { useKept, useReading } from "./useKept";

const MODES = [
  { value: "system", label: "iPhone" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

type Mode = (typeof MODES)[number]["value"];

interface Swatch {
  readonly page: string;
  readonly card: string;
  readonly text: string;
  readonly muted: string;
  readonly accent: string;
}

/** Tern's own colours (`styles/themes.css`); every other theme's are its palette's. */
const TERN: Readonly<Record<string, Swatch>> = {
  "tern-dark": {
    page: "#0f1115",
    card: "#1d2128",
    text: "#d7dce4",
    muted: "#8b93a1",
    accent: "#c98a1a",
  },
  "tern-light": {
    page: "#efefec",
    card: "#ffffff",
    text: "#1b1c20",
    muted: "#6a6c74",
    accent: "#3d6fff",
  },
};

function swatchOf(id: string): Swatch {
  const palette = PALETTES.find((each) => each.id === id)?.colors;
  if (palette !== undefined)
    return {
      page: palette.page,
      card: palette.card,
      text: palette.t1,
      muted: palette.t3,
      accent: palette.accent,
    };
  return TERN[id] ?? (TERN["tern-dark"] as Swatch);
}

export function LookPart({ client }: { client: AppClient }) {
  const [look, setLook] = useKept<AppLook>("look");
  const [problem, setProblem] = useState<string | null>(null);
  useReading(client, "look", look === null && problem === null);
  useEffect(() => {
    const stop = follow(client.subscribe(AppLookStore, "changed"), setLook);
    client
      .port(AppLookStore)
      .read({})
      .then(setLook, (failure: unknown) => setProblem(failureWords(failure)));
    return stop;
  }, [client, setLook]);

  /** Writes the look with `change`, read again once if another device changed it meanwhile. */
  const change = async (patch: Partial<AppLookValues>): Promise<void> => {
    setProblem(null);
    lookChangeAsked(() =>
      setProblem(
        "Saved, but the server did not give the theme's colours. The app asks again when it opens next.",
      ),
    );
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
  const style = values.style ?? "tern";
  const chosen = {
    dark: values.themeDark ?? "tern-dark",
    light: values.themeLight ?? "tern-light",
  };
  const ready = look !== null;
  return (
    <Section title="Look">
      <View style={styles.preview} accessibilityLabel="How the chat looks now">
        <Sample style={style} size="large" />
      </View>

      <Text style={styles.label}>Light or dark</Text>
      <Segments
        label="Light or dark"
        choices={MODES}
        chosen={mode}
        disabled={!ready}
        onPick={(themeMode) => void change({ themeMode })}
      />

      <Text style={styles.label}>Style</Text>
      <View style={styles.grid}>
        {STYLES.map((each) => {
          const on = each.id === style;
          return (
            <Pressable
              key={each.id}
              accessibilityRole="radio"
              accessibilityLabel={`${each.name}: ${each.words}`}
              accessibilityState={{ selected: on, disabled: !ready }}
              disabled={!ready}
              onPress={() => void change({ style: each.id })}
              style={({ pressed }) => [
                styles.styleCard,
                on && styles.cardOn,
                pressed && styles.pressed,
              ]}
            >
              <Sample style={each.id} size="small" />
              <Text style={styles.cardName}>{each.name}</Text>
              <Text style={styles.cardWords}>{each.words}</Text>
            </Pressable>
          );
        })}
      </View>

      {(["dark", "light"] as const).map((themeMode) => (
        <Fold
          key={themeMode}
          title={themeMode === "dark" ? "Dark themes" : "Light themes"}
          aside={THEMES.find((theme) => theme.id === chosen[themeMode])?.name ?? ""}
        >
          <View style={styles.grid}>
            {THEMES.filter((theme) => theme.mode === themeMode).map((theme) => (
              <ThemeCard
                key={theme.id}
                theme={theme}
                chosen={chosen[themeMode] === theme.id}
                disabled={!ready}
                onPick={() =>
                  void change(
                    themeMode === "dark" ? { themeDark: theme.id } : { themeLight: theme.id },
                  )
                }
              />
            ))}
          </View>
        </Fold>
      ))}

      <Line
        title="Group tool calls"
        detail="Two or more tool calls in a row show as one card, with the short lines written between them. Tap it to see each call."
      >
        <AppSwitch
          accessibilityLabel="Group tool calls"
          value={values.groupTools ?? true}
          disabled={!ready}
          onValueChange={(next) => change({ groupTools: next })}
        />
      </Line>
      <Text style={styles.note}>
        The look every device shares: a change here shows on your other devices too. A new theme
        reloads the app, which comes back to this page.
      </Text>
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
    </Section>
  );
}

/** A few lines of a chat drawn in `style`: the person's message, a step card and a line of the answer. */
function Sample({ style, size }: { style: string; size: "small" | "large" }) {
  const look = styleLook(style);
  const small = size === "small";
  const font = small ? 10 : 14;
  return (
    <View style={[styles.sample, small && styles.sampleSmall]} pointerEvents="none">
      <View style={[styles.sampleUser, !look.userAtStart && styles.sampleUserEnd, look.user]}>
        <Text style={[styles.sampleText, { fontSize: font }, look.userText]} numberOfLines={1}>
          {look.userMark === null ? "" : `${look.userMark} `}Why is it slow?
        </Text>
      </View>
      <View style={[styles.sampleCard, look.card]}>
        <View style={[styles.sampleCardHead, look.cardHead]}>
          <View style={styles.sampleDot} />
          <Text style={[styles.sampleCardName, { fontSize: font - 1 }]} numberOfLines={1}>
            read · window.ts
          </Text>
        </View>
      </View>
      <Text
        style={[styles.sampleText, { fontSize: font }, look.prose]}
        numberOfLines={small ? 2 : 3}
      >
        Most of each window was data nothing draws; it is left out now.
      </Text>
    </View>
  );
}

/** A theme as a small picture of the app in its own colours, with its name; the chosen one has a check. */
function ThemeCard({
  theme,
  chosen,
  disabled,
  onPick,
}: {
  theme: ThemeInfo;
  chosen: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  const swatch = swatchOf(theme.id);
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={theme.name}
      accessibilityState={{ selected: chosen, disabled }}
      disabled={disabled}
      onPress={onPick}
      style={({ pressed }) => [
        styles.themeCard,
        chosen && styles.cardOn,
        pressed && styles.pressed,
      ]}
    >
      <View style={[styles.picture, { backgroundColor: swatch.page }]}>
        <View style={[styles.pictureCard, { backgroundColor: swatch.card }]}>
          <View style={[styles.pictureLine, { backgroundColor: swatch.text, width: "70%" }]} />
          <View style={[styles.pictureLine, { backgroundColor: swatch.muted, width: "45%" }]} />
        </View>
        <View style={[styles.pictureBubble, { backgroundColor: swatch.accent }]} />
      </View>
      <View style={styles.themeName}>
        <Text style={styles.cardName} numberOfLines={1}>
          {theme.name}
        </Text>
        {chosen ? <Icon name="checkmark" size={12} color={colors.accent} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  preview: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: 12,
  },
  label: { color: colors.muted, fontSize: 13, fontWeight: "600", marginTop: 14, marginBottom: 6 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  styleCard: {
    width: "47%",
    flexGrow: 1,
    gap: 4,
    padding: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  cardOn: { borderColor: colors.accent, borderWidth: 2 },
  pressed: { opacity: 0.7 },
  cardName: { color: colors.text, fontSize: 14, fontWeight: "600", flexShrink: 1 },
  cardWords: { color: colors.muted, fontSize: 12, lineHeight: 16 },
  sample: { gap: 8 },
  sampleSmall: { gap: 5, marginBottom: 4 },
  sampleUser: {
    alignSelf: "flex-start",
    maxWidth: "85%",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  sampleUserEnd: { alignSelf: "flex-end" },
  sampleText: { color: colors.text },
  sampleCard: {
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  sampleCardHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  sampleDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#6fbf86" },
  sampleCardName: { color: colors.muted, fontFamily: "Menlo" },
  themeCard: {
    width: "47%",
    flexGrow: 1,
    gap: 6,
    padding: 6,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  picture: { height: 64, borderRadius: 8, padding: 6, justifyContent: "space-between" },
  pictureCard: { borderRadius: 5, padding: 5, gap: 4 },
  pictureLine: { height: 4, borderRadius: 2 },
  pictureBubble: { alignSelf: "flex-end", width: 26, height: 10, borderRadius: 5 },
  themeName: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 2 },
  note: { color: colors.muted, fontSize: 13, marginTop: 10 },
  problem: { color: colors.danger, fontSize: 13, marginTop: 4 },
});
