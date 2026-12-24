/**
 * The banners for updates, below the top bar: the server's own update while it goes on and as it ended
 * (`serverUpdate.ts`), as the web app's card tells it, except while Settings → App shows the same; and the app's updates
 * over the air. An update found is offered first: Download, or Later (it is
 * offered again at the next start), unless updates download by themselves (Settings → App → This app). While it
 * downloads its bar shows how far it is; once it is in, Restart runs it now, Later leaves it for the next start.
 * Settings → App → This app has the same.
 */
import type { AppClient } from "@omp-app/client";
import * as Updates from "expo-updates";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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

export function UpdateBanner({ client }: { client: AppClient }) {
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + BELOW_BAR }]}>
      <ServerUpdateBanner client={client} />
      <BundleUpdateBanner />
    </View>
  );
}

function ServerUpdateBanner({ client }: { client: AppClient }) {
  const { step, inSettings } = useServerUpdate(client);
  const update = serverUpdateOf(client);
  // iOS may have ended the app in the middle of one, or another device started it.
  useEffect(() => {
    const timer = setTimeout(() => update.read().catch(() => undefined), LOOK_AFTER_MS);
    return () => clearTimeout(timer);
  }, [update]);
  const back = step.kind === "back" && !inSettings;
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
  if (step.kind === "none" || inSettings) return null;
  return (
    <View style={styles.banner} accessibilityLabel="omp-app update">
      <View style={styles.words}>
        <ServerUpdateLine step={step} />
      </View>
      {step.kind === "back" || step.kind === "failed" ? (
        <Pressable accessibilityRole="button" onPress={() => update.dismiss()} hitSlop={12}>
          <Text style={styles.later}>Close</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function BundleUpdateBanner() {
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
  if (state.kind === "none") return null;
  return (
    <View style={styles.banner} accessibilityLabel="App update">
      {state.kind === "downloading" ? (
        <View style={styles.words} accessibilityRole="progressbar">
          <Text style={styles.title}>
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
            <Text style={styles.title}>
              {state.kind === "available" ? "An update is available" : "An update is ready"}
            </Text>
            <Text style={styles.said}>
              {state.kind === "available"
                ? "Download it now, or it is offered again at the next start."
                : "Restart runs it now; it runs at the next start anyway."}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => setPutOff(state.kind === "available" ? "available" : "ready")}
            hitSlop={8}
          >
            <Text style={styles.later}>Later</Text>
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
            <Text style={styles.restartWords}>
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
