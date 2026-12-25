/**
 * A device asking to pair, wherever the app is, as the web's prompt (`RequestPrompt`): its name and the 6 digits it
 * shows, to allow or deny. Not now puts it away (the request waits in Settings → App → Devices); it closes by itself
 * when the request is answered elsewhere or ends.
 */
import type { AppClient } from "@omp-app/client";
import { DevicesPort } from "@omp-app/contracts";
import { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { DEVICE_KIND_WORDS } from "../../ui/src/pairing/deviceKinds";
import { panelWarning } from "../../ui/src/pairing/panelWords";
import { usePairingRequests } from "../../ui/src/pairing/requests";
import { useGone } from "../../ui/src/useAtPress";
import { Button } from "./dashboard/kit";
import { failureWords } from "./settings/app/kit";
import { colors } from "./theme";

export function PairPrompt({ client }: { client: AppClient }) {
  const requests = usePairingRequests(client);
  const [putAway, setPutAway] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<string | null>(null);
  // Answered, it closes at the press; refused by the server, it is back with why. The next request asks once this one's
  // answer is in: a double click never answers that one too.
  const { gone: answered, away } = useGone<string>();
  const request = answered.size > 0 ? undefined : requests.find((each) => !putAway.has(each.id));
  if (request === undefined) return null;
  const warning = panelWarning(request);
  const notNow = () => setPutAway((now) => new Set([...now, request.id]));
  const answer = (allow: boolean) => {
    setProblem(null);
    const devices = client.port(DevicesPort);
    const requestId = request.id;
    away(requestId, () =>
      allow ? devices.allow({ requestId }) : devices.deny({ requestId }),
    ).catch((failure: unknown) => setProblem(failureWords(failure)));
  };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={notNow}>
      <View style={styles.scrim}>
        <View style={styles.card} accessibilityViewIsModal>
          <Text style={styles.title} accessibilityRole="header">
            A device wants to pair
          </Text>
          <Text style={styles.words}>
            <Text style={styles.name}>{request.name}</Text> ({DEVICE_KIND_WORDS[request.kind]}) asks
            to pair with this app. Once paired, it can use the app as you: your chats, files and
            settings.
          </Text>
          <View style={styles.digitsBox}>
            <Text style={styles.small}>It should show the same digits:</Text>
            <Text style={styles.digits}>
              {request.code.slice(0, 3)} {request.code.slice(3)}
            </Text>
          </View>
          {warning === null ? null : <Text style={styles.warning}>{warning}</Text>}
          <Text style={styles.small}>
            Allow only if the digits match and you just asked on that device. Deny turns it down; it
            can ask again.
          </Text>
          {problem === null ? null : (
            <Text style={styles.problem} accessibilityRole="alert">
              {problem}
            </Text>
          )}
          <View style={styles.buttons}>
            <Button label="Deny" onPress={() => answer(false)} />
            <Button label="Allow" primary onPress={() => answer(true)} />
          </View>
          <Pressable accessibilityRole="button" onPress={notNow} hitSlop={8}>
            <Text style={styles.notNow}>Not now (it waits in Settings → App → Devices)</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  card: {
    width: "100%",
    maxWidth: 420,
    gap: 12,
    padding: 20,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  title: { color: colors.text, fontSize: 18, fontWeight: "700" },
  words: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  name: { color: colors.text, fontWeight: "600" },
  digitsBox: {
    alignItems: "center",
    gap: 4,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  digits: {
    color: colors.text,
    fontSize: 32,
    fontWeight: "500",
    letterSpacing: 2,
    fontVariant: ["tabular-nums"],
  },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  warning: { color: colors.text, fontSize: 14, fontWeight: "600" },
  problem: { color: colors.danger, fontSize: 14 },
  buttons: { flexDirection: "row", justifyContent: "flex-end", gap: 10 },
  notNow: { color: colors.accent, fontSize: 14, textAlign: "center" },
});
