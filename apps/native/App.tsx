import type { AppClient, ConnectionState } from "@omp-app/client";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { connect } from "./src/connection";
import { PairScreen } from "./src/PairScreen";
import { forgetServer, loadServer, type SavedServer, saveServer } from "./src/saved";
import { colors } from "./src/theme";

export default function App() {
  // undefined while the Keychain is read; null when the app is paired with no server.
  const [server, setServer] = useState<SavedServer | null | undefined>(undefined);
  // Why the app is back at pairing, when the server ended it (this iPhone removed there).
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    loadServer().then(setServer, () => setServer(null));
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

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.app}>
        {server === undefined ? (
          <ActivityIndicator style={styles.center} color={colors.muted} />
        ) : server === null ? (
          <PairScreen onPaired={paired} notice={notice} />
        ) : (
          <Connected server={server} onForget={forget} />
        )}
        <StatusBar style="light" />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

/** The link to a paired server and its state (M1); the chat list comes here next. */
function Connected({
  server,
  onForget,
}: {
  server: SavedServer;
  onForget: (why?: string | null) => void;
}) {
  const [state, setState] = useState<ConnectionState>("connecting");
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const client: AppClient = connect(server);
    setState(client.connectionState);
    const stop = client.onConnectionState((event) => {
      if (event.refusal === "unpaired") {
        onForget("This iPhone is no longer paired with the server. Pair it again.");
        return;
      }
      setState(event.state);
      setProblem(event.error?.message ?? null);
    });
    return () => {
      stop();
      client.dispose();
    };
  }, [server, onForget]);

  return (
    <View style={styles.connected}>
      <Text style={styles.title}>{new URL(server.origin).host}</Text>
      <Text style={styles.note} testID="connection-state">
        {state === "open" ? "Connected" : state}
      </Text>
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      <Pressable accessibilityRole="button" onPress={() => onForget()} style={styles.forget}>
        <Text style={styles.forgetLabel}>Forget this server</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  app: { flex: 1, backgroundColor: colors.background },
  center: { flex: 1 },
  connected: { flex: 1, padding: 24, gap: 10, justifyContent: "center" },
  title: { color: colors.text, fontSize: 22, fontWeight: "600" },
  note: { color: colors.muted, fontSize: 16 },
  problem: { color: colors.danger, fontSize: 15 },
  forget: { marginTop: 24, paddingVertical: 12 },
  forgetLabel: { color: colors.accent, fontSize: 17 },
});
