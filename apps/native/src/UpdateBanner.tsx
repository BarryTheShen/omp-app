/**
 * The banner for updates over the air, below the top bar. An update found is offered first: Download, or Later (it is
 * offered again at the next start), unless updates download by themselves (Settings → App → This app). While it
 * downloads its bar shows how far it is; once it is in, Restart runs it now, Later leaves it for the next start.
 * Settings → App → This app has the same.
 */
import * as Updates from "expo-updates";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { downloadBundleUpdate, restartIntoUpdate } from "./bundleUpdates";
import { colors } from "./theme";
import { type PutOff, updateBannerState } from "./updateBannerState";

/** Below the top bar's buttons (44 pt, with their margins). */
const BELOW_BAR = 58;

export function UpdateBanner() {
  const insets = useSafeAreaInsets();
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
    <View
      pointerEvents="box-none"
      style={[styles.wrap, { top: insets.top + BELOW_BAR }]}
      accessibilityLabel="App update"
    >
      <View style={styles.banner}>
        {state.kind === "downloading" ? (
          <View style={styles.words} accessibilityRole="progressbar">
            <Text style={styles.title}>
              Downloading an update
              {state.share === null ? "…" : ` (${Math.round(state.share * 100)} %)`}
            </Text>
            <View style={styles.track}>
              <View
                style={[styles.fill, { width: `${Math.round((state.share ?? 0.08) * 100)}%` }]}
              />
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
                {state.kind === "available"
                  ? "Download"
                  : restartTapped
                    ? "Restarting…"
                    : "Restart"}
              </Text>
            </Pressable>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 10, right: 10, zIndex: 40 },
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
