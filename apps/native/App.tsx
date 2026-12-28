import type { AppClient, ConnectionState } from "@omp-app/client";
import { DevicesPort } from "@omp-app/contracts";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Appearance, AppState, StyleSheet, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { deliverUnsent } from "../ui/src/chat/deliverUnsent";
import { Glance } from "./modules/glance";
import { resumed, stepDone, timeWith } from "./src/appTimes";
import { lookForBundleUpdate } from "./src/bundleUpdates";
import { NativeChat } from "./src/chat";
import { connect } from "./src/connection";
import { crumb, reportWith, zz } from "./src/diagnostics";
import { enterServer, leaveServer } from "./src/leaving";
import { watchLink } from "./src/linkWatch";
import { Navigator } from "./src/Navigator";
import { PairScreen } from "./src/PairScreen";
import { useReloading } from "./src/reload";
import { forgetServer, loadServer, type SavedServer, saveServer } from "./src/saved";
import { smoothEnds, smoothMoves, smoothScrolls, smoothTap } from "./src/smoothness";
import { clockStyle, colors, themeMode } from "./src/theme";
import { toTop } from "./src/toTop";
import { touchedControl, touchedElement } from "./src/touched";
import { useThemeSync } from "./src/useThemeSync";

/** Leaving a server: who ended it, and what the pairing screen says of it. */
interface Left {
  readonly origin: string;
  /** The person did, on this phone: what waits to be sent goes too. */
  readonly forgotten: boolean;
  readonly notice: string | null;
}

/** How long a Forget waits for the server to end this phone's key. */
const LEAVE_MS = 4_000;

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

  const [left, setLeft] = useState<Left | null>(null);
  const paired = useCallback((next: SavedServer) => {
    setNotice(null);
    // The last look at what the server before left (`left`) must not take what the next one brings.
    setLeft(null);
    enterServer(next.origin);
    const enter = () => {
      setServer(next);
      // The widget shows this one's threads from now on, not only once the app is opened again.
      Glance.refresh();
    };
    saveServer(next).then(enter, enter);
  }, []);

  const leave = useCallback((from: Left) => {
    setNotice(from.notice);
    forgetServer().finally(() => {
      setServer(null);
      setLeft(from);
      // Paired with none now: the widget goes empty.
      Glance.refresh();
    });
  }, []);
  // Once its screens are gone, which write as they go; again a moment later, for what was being written then.
  useEffect(() => {
    if (left === null) return;
    const clear = () => leaveServer(left.origin, left.forgotten);
    clear();
    const again = setTimeout(clear, 1_500);
    return () => clearTimeout(again);
  }, [left]);

  // What iOS draws itself (the keyboard, alerts, menus) goes with the theme: the app is built dark (`userInterfaceStyle`).
  useEffect(() => Appearance.setColorScheme(themeMode()), []);

  // No screen, and nothing that moves on one, while the app loads itself again.
  if (useReloading()) return <View style={styles.app} />;

  return (
    // The drawer's swipe runs on react-native-gesture-handler, which needs its root view.
    // Every finger going down, for the rage-tap count (`smoothTap`); the capture answers no, so the touch goes on as before.
    <GestureHandlerRootView
      style={styles.app}
      onStartShouldSetResponderCapture={(event) => {
        const { pageX, pageY, touches } = event.nativeEvent;
        const on = touchedElement(event);
        // Several fingers at once are no tap: iPadOS's swipe to another app was told as three quick ones in one spot.
        if (touches.length > 1) smoothScrolls();
        else smoothTap(pageX, pageY, on);
        toTop.finger(pageY, touchedControl(on));
        zz("down", Math.round(pageX), Math.round(pageY), touches.length);
        return false;
      }}
      onTouchMove={({ nativeEvent }) => smoothMoves(nativeEvent.pageX, nativeEvent.pageY)}
      // A swipe back or the drawer's took the finger over.
      onTouchCancel={() => {
        zz("CANCEL");
        smoothScrolls();
      }}
      onTouchEnd={({ nativeEvent }) => {
        zz("up", Math.round(nativeEvent.pageX), Math.round(nativeEvent.pageY));
        smoothEnds(nativeEvent.pageX, nativeEvent.pageY);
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
          <Connected server={server} onLeave={leave} />
        )}
        {/* Under a sheet and before the pages; each stack of pages has its own (`Pages.tsx`). */}
        <StatusBar style={clockStyle()} />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/** The link to a paired server, for as long as the app is paired with it. */
function Connected({ server, onLeave }: { server: SavedServer; onLeave: (left: Left) => void }) {
  const [client, setClient] = useState<AppClient | null>(null);
  /** The person pressed Forget: the server ending this phone's key is no news then. */
  const leaving = useRef(false);
  /** The server said that it knows this phone no more. */
  const unpaired = useRef(false);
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
        unpaired.current = true;
        if (!leaving.current)
          onLeave({
            origin: server.origin,
            forgotten: false,
            notice: "This iPhone is no longer paired with the server. Pair it again.",
          });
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
  }, [server, onLeave]);

  const forget = useCallback(async () => {
    leaving.current = true;
    // Its key ends on the server too: the one kept here may be in a backup of this phone.
    const ended = await Promise.race([
      client?.port(DevicesPort).remove({ deviceId: server.deviceId }),
      new Promise<undefined>((done) => setTimeout(done, LEAVE_MS)),
    ]).then(
      (answer) => answer !== undefined,
      // The server ends this phone's link with its key, and that is all it hears of it: the answer stays behind.
      () => unpaired.current,
    );
    onLeave({
      origin: server.origin,
      forgotten: true,
      notice: ended
        ? null
        : "The server could not be reached, so it still lists this iPhone. Remove it there, in Settings → App → Devices.",
    });
  }, [client, server, onLeave]);

  const askToForget = useCallback(() => {
    Alert.alert(
      new URL(server.origin).host,
      "Forget this server? Its chats go from this iPhone, and what you typed and did not send. The app pairs again before it can reach it.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Forget", style: "destructive", onPress: () => void forget() },
      ],
    );
  }, [server, forget]);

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
