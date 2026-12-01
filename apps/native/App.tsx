import { APP_PROTOCOL, HelloFrame } from "@omp-app/contracts";
import { StatusBar } from "expo-status-bar";
import { StyleSheet, Text, View } from "react-native";

/** Proves the shared packages run here: the protocol name and a zod check from `@omp-app/contracts`. */
const sharedCheck = `${APP_PROTOCOL} · empty hello ${HelloFrame.safeParse({}).success ? "accepted" : "rejected"}`;

export default function App() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>omp app</Text>
      <Text style={styles.note}>React Native trial</Text>
      <Text style={styles.note}>{sharedCheck}</Text>
      <StatusBar style="light" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#14171c",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  title: { color: "#d7dce4", fontSize: 28, fontWeight: "600" },
  note: { color: "#8b93a1", fontSize: 15 },
});
