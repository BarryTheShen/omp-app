/**
 * The banners below a chat's top bar: that what tells the person's words from others' was replaced on the server
 * (`WordsBanner`); the server's own update while it goes on and as it ended (`serverUpdate.ts`), as the web app's card
 * tells it; and the app's updates over the air. An update found is offered
 * first: Download, or Later (it is offered again at the next start), unless updates download by themselves (Settings →
 * App → This app). While it downloads its bar shows how far it is; once it is in, Restart runs it now, Later leaves it
 * for the next start. Over a chat only (`overChat`): on every other screen they lay on its first rows, the chat list's
 * search among them, and in Settings on the row that leads to the same (Settings → App → Version and updates).
 */

import type { AppClient } from "@omp-app/client";
import { brand } from "@omp-app/contracts/brand";
import * as Updates from "expo-updates";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useOtherMark, WORDS_MARK_CHANGED } from "../../ui/src/pairing/vouched";
import { downloadBundleUpdate, restartIntoUpdate } from "./bundleUpdates";
import { ServerUpdateLine } from "./ServerUpdateLine";
import { inFront, serverUpdateOf, useServerUpdate } from "./serverUpdate";
import { colors } from "./theme";
import { type PutOff, updateBannerState } from "./updateBannerState";

/** Below the top bar's buttons (44 pt, with their margins). */
const BELOW_BAR = 58;
/** How long after its start the app asks whether the server updates just now: past what the first chat waits on. */
const LOOK_AFTER_MS = 5_000;
/** How long "The server is back" stays, seen. */
const BACK_SHOWN_MS = 8_000;
/** The text grows with the system's size up to this: at the largest the banner covered half the chat. */
const LARGEST = 1.6;

export function UpdateBanner({ client, overChat }: { client: AppClient; overChat: boolean }) {
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + BELOW_BAR }]}>
      <WordsBanner client={client} overChat={overChat} />
      <ServerUpdateBanner client={client} overChat={overChat} />
      <BundleUpdateBanner overChat={overChat} />
    </View>
  );
}

/** Until the person says they know, as the web app's `WordsNotice`. */
function WordsBanner({ client, overChat }: { client: AppClient; overChat: boolean }) {
  const [other, take] = useOtherMark(client);
  const [away, setAway] = useState(false);
  if (other === null || away || !overChat) return null;
  return (
    <View style={[styles.banner, styles.tall]} accessibilityLabel="Your messages">
      <Text style={styles.warning} accessibilityRole="alert" maxFontSizeMultiplier={LARGEST}>
        {WORDS_MARK_CHANGED}
      </Text>
      <View style={styles.answers}>
        <Pressable accessibilityRole="button" onPress={() => setAway(true)} hitSlop={8}>
          <Text style={styles.later} maxFontSizeMultiplier={LARGEST}>
            Not now
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={take}
          style={({ pressed }) => [styles.known, pressed && styles.pressed]}
        >
          <Text style={styles.knownWords} maxFontSizeMultiplier={LARGEST}>
            Confirm new setup
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function ServerUpdateBanner({ client, overChat }: { client: AppClient; overChat: boolean }) {
  const { step } = useServerUpdate(client);
  const update = serverUpdateOf(client);
  // iOS may have ended the app in the middle of one, or another device started it.
  useEffect(() => {
    const timer = setTimeout(() => update.read().catch(() => undefined), LOOK_AFTER_MS);
    return () => clearTimeout(timer);
  }, [update]);
  const back = step.kind === "back" && overChat;
  useEffect(() => {
    if (!back) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    void inFront().then(() => {
      if (!gone) timer = setTimeout(() => update.dismiss(), BACK_SHOWN_MS);
    });
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [back, update]);
  if (step.kind === "none" || !overChat) return null;
  return (
    <View style={styles.banner} accessibilityLabel={`${brand.name} update`}>
      <View style={styles.words}>
        <ServerUpdateLine step={step} largest={LARGEST} />
      </View>
      {step.kind === "back" || step.kind === "failed" ? (
        <Pressable accessibilityRole="button" onPress={() => update.dismiss()} hitSlop={12}>
          <Text style={styles.later} maxFontSizeMultiplier={LARGEST}>
            Close
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function BundleUpdateBanner({ overChat }: { overChat: boolean }) {
  const { isUpdateAvailable, isDownloading, downloadProgress, isUpdatePending } =
    Updates.useUpdates();
  const [putOff, setPutOff] = useState<PutOff>(null);
  const [restartTapped, setRestartTapped] = useState(false);
  const state = updateBannerState(
    {
      enabled: Updates.isEnabled,
      isUpdateAvailable,
      isDownloading,
      downloadProgress,
      isUpdatePending,
    },
    putOff,
  );
  if (state.kind === "none" || !overChat) return null;
  return (
    <View style={styles.banner} accessibilityLabel="App update">
      {state.kind === "downloading" ? (
        <View style={styles.words} accessibilityRole="progressbar">
          <Text style={styles.title} maxFontSizeMultiplier={LARGEST}>
            Downloading an update
            {state.share === null ? "…" : ` (${Math.round(state.share * 100)} %)`}
          </Text>
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${Math.round((state.share ?? 0.08) * 100)}%` }]} />
          </View>
        </View>
      ) : (
        <>
          <View style={styles.words}>
            <Text style={styles.title} maxFontSizeMultiplier={LARGEST}>
              {state.kind === "available" ? "An update is available" : "An update is ready"}
            </Text>
            <Text style={styles.said} maxFontSizeMultiplier={LARGEST}>
              {state.kind === "available"
                ? "Download it now, or wait for the offer at the next start."
                : "Restart to install the update now. Otherwise it is installed at the next start."}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => setPutOff(state.kind === "available" ? "available" : "ready")}
            hitSlop={8}
          >
            <Text style={styles.later} maxFontSizeMultiplier={LARGEST}>
              Later
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              if (state.kind === "available") {
                downloadBundleUpdate();
                return;
              }
              setRestartTapped(true);
              restartIntoUpdate();
            }}
            style={({ pressed }) => [styles.restart, pressed && styles.pressed]}
          >
            <Text style={styles.restartWords} maxFontSizeMultiplier={LARGEST}>
              {state.kind === "available" ? "Download" : restartTapped ? "Restarting…" : "Restart"}
            </Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 10, right: 10, zIndex: 40, gap: 8 },
  // No wider than a large phone's: in the middle of a wide window.
  banner: {
    width: "100%",
    maxWidth: 480,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 18,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  // Its words over its buttons.
  tall: { flexDirection: "column", alignItems: "stretch" },
  warning: { color: colors.text, fontSize: 15, lineHeight: 20 },
  answers: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 16 },
  known: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  knownWords: { color: colors.text, fontSize: 15, fontWeight: "600" },
  words: { flex: 1, gap: 4 },
  title: { color: colors.text, fontSize: 15, fontWeight: "600" },
  said: { color: colors.muted, fontSize: 13 },
  track: { height: 4, borderRadius: 2, backgroundColor: colors.border, overflow: "hidden" },
  fill: { height: 4, borderRadius: 2, backgroundColor: colors.accent },
  later: { color: colors.muted, fontSize: 15 },
  restart: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: colors.accent,
  },
  restartWords: { color: colors.onAccent, fontSize: 15, fontWeight: "600" },
  pressed: { opacity: 0.8 },
});
