import type { AppClient, ConnectionState } from "@omp-app/client";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Appearance, AppState, StyleSheet } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { deliverUnsent } from "../ui/src/chat/deliverUnsent";
import { resumed, stepDone, timeWith } from "./src/appTimes";
import { lookForBundleUpdate } from "./src/bundleUpdates";
import { NativeChat } from "./src/chat";
import { connect } from "./src/connection";
import { crumb, reportWith } from "./src/diagnostics";
import { watchLink } from "./src/linkWatch";
import { Navigator } from "./src/Navigator";
import { PairScreen } from "./src/PairScreen";
import { forgetServer, loadServer, type SavedServer, saveServer } from "./src/saved";
import { smoothTap } from "./src/smoothness";
import { colors, themeMode } from "./src/theme";
import { touchedElement } from "./src/touched";
import { useThemeSync } from "./src/useThemeSync";

export default function App() {
  // undefined while the Keychain is read; null when the app is paired with no server.
  const [server, setServer] = useState<SavedServer | null | undefined>(undefined);
  // Why the app is back at pairing, when the server ended it (this iPhone removed there).
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    loadServer().then(
      (saved) => {
        setServer(saved);
        // Saved before the background check: kept again, readable with the phone locked.
        if (saved !== null) saveServer(saved).catch(() => undefined);
      },
      () => setServer(null),
    );
  }, []);

  const paired = useCallback((next: SavedServer) => {
    setNotice(null);
    saveServer(next).then(
      () => setServer(next),
      () => setServer(next),
    );
  }, []);

  const forget = useCallback((why: string | null = null) => {
    setNotice(why);
    forgetServer().finally(() => setServer(null));
  }, []);

  // What iOS draws itself goes with the theme: the app is built dark (`userInterfaceStyle`), and in a light one the clock
  // and the battery at the top stood white on white, as iOS no longer takes their colour from `StatusBar`.
  useEffect(() => Appearance.setColorScheme(themeMode()), []);

  return (
    // The drawer's swipe runs on react-native-gesture-handler, which needs its root view.
    // Every finger going down, for the rage-tap count (`smoothTap`); the capture answers no, so the touch goes on as before.
    <GestureHandlerRootView
      style={styles.app}
      onStartShouldSetResponderCapture={(event) => {
        const { pageX, pageY } = event.nativeEvent;
        smoothTap(pageX, pageY, touchedElement(event));
        return false;
      }}
    >
      <SafeAreaProvider>
        {server === undefined || server === null ? (
          <SafeAreaView style={styles.app}>
            {server === undefined ? (
              <ActivityIndicator style={styles.app} color={colors.muted} />
            ) : (
              <PairScreen onPaired={paired} notice={notice} />
            )}
          </SafeAreaView>
        ) : (
          <Connected server={server} onForget={forget} />
        )}
        <StatusBar style={themeMode() === "light" ? "dark" : "light"} />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/** The link to a paired server, for as long as the app is paired with it. */
function Connected({
  server,
  onForget,
}: {
  server: SavedServer;
  onForget: (why?: string | null) => void;
}) {
  const [client, setClient] = useState<AppClient | null>(null);
  const [state, setState] = useState<ConnectionState>("connecting");
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const next = connect(server);
    timeWith(next);
    reportWith(next);
    setClient(next);
    setState(next.connectionState);
    const stop = next.onConnectionState((event) => {
      if (event.refusal === "unpaired") {
        onForget("This iPhone is no longer paired with the server. Pair it again.");
        return;
      }
      if (event.state === "open") stepDone("connected");
      crumb(`link ${event.state}${event.error ? `: ${event.error.message.slice(0, 80)}` : ""}`);
      setState(event.state);
      setProblem(event.error?.message ?? null);
    });
    // The launch's look for an update, offered unless updates download by themselves; returns to the front look again.
    lookForBundleUpdate();
    // Each return from the background is timed as its own phase (`appTimes.ts`).
    let away = false;
    const watch = AppState.addEventListener("change", (now) => {
      if (now === "background") away = true;
      else if (now === "active" && away) {
        away = false;
        resumed();
        lookForBundleUpdate();
      }
    });
    return () => {
      watch.remove();
      stop();
      next.dispose();
    };
  }, [server, onForget]);

  const askToForget = useCallback(() => {
    Alert.alert(
      new URL(server.origin).host,
      "Forget this server? The app pairs again before it can reach it.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Forget", style: "destructive", onPress: () => onForget() },
      ],
    );
  }, [server, onForget]);

  // The link checked when the app comes back to the front and every 30 s while it is there (`linkWatch.ts`).
  useEffect(() => (client === null ? undefined : watchLink(client)), [client]);
  // Messages the app was ended on before the server had them, in chats no screen shows now.
  useEffect(
    () =>
      client === null
        ? undefined
        : deliverUnsent(
            client,
            (left) =>
              new NativeChat(
                client,
                "threadId" in left
                  ? { kind: "existing", threadId: left.threadId, folder: null }
                  : { kind: "new", folder: left.folder, home: left.key },
              ),
          ),
    [client],
  );
  // The look every device shares picks the theme; a new one shows after a reload (`useThemeSync`).
  useThemeSync(client, server.origin);

  if (client === null) return <ActivityIndicator style={styles.app} color={colors.muted} />;
  return (
    <Navigator
      client={client}
      state={state}
      problem={problem}
      origin={server.origin}
      onForget={askToForget}
    />
  );
}

const styles = StyleSheet.create({
  app: { flex: 1, backgroundColor: colors.background },
});
