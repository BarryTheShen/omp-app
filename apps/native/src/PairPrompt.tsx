/**
 * A device asking to pair, wherever the app is, as the web's prompt (`RequestPrompt`): its name, where it asks from and
 * the 6 digits it shows, to allow or deny; all that wait stand side by side. Not now puts it away (the requests wait in
 * Settings → App → Devices); it closes by itself when they are answered elsewhere or end. The app's root has one, and so
 * has a page that covers all (`Questions`): iOS shows nothing of the root's over it.
 */
import type { AppClient } from "@omp-app/client";
import { DevicesPort, type PairingRequest } from "@omp-app/contracts";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { askTitle, SEVERAL_ASK, useAskedFrom } from "../../ui/src/pairing/askedFrom";
import { DEVICE_KIND_WORDS } from "../../ui/src/pairing/deviceKinds";
import { panelWarning } from "../../ui/src/pairing/panelWords";
import { usePairingRequests } from "../../ui/src/pairing/requests";
import { useGone } from "../../ui/src/useAtPress";
import { Button } from "./dashboard/kit";
import { failureWords } from "./settings/app/kit";
import { colors } from "./theme";
import { useUntilShown } from "./untilShown";

/** The requests put away with Not now, for each place that shows them. */
const putAway = {
  ids: new Set() as ReadonlySet<string>,
  hearers: new Set<() => void>(),
  add(ids: readonly string[]): void {
    putAway.ids = new Set([...putAway.ids, ...ids]);
    for (const hear of [...putAway.hearers]) hear();
  },
  subscribe(hear: () => void): () => void {
    putAway.hearers.add(hear);
    return () => void putAway.hearers.delete(hear);
  },
};

export function PairPrompt({ client }: { client: AppClient }) {
  const requests = usePairingRequests(client);
  const away = useSyncExternalStore(putAway.subscribe, () => putAway.ids);
  const [problem, setProblem] = useState<string | null>(null);
  // Answered, it goes at the press; refused by the server, it is back with why. The others take no press until this one's
  // answer is in: a double tap never answers one that moved under it.
  const { gone: answered, away: goes } = useGone<string>();
  const fromOf = useAskedFrom(client, requests);
  const shown = requests.filter((each) => !away.has(each.id) && !answered.has(each.id));
  if (shown.length === 0) return null;
  const several = shown.length > 1;
  const notNow = () => putAway.add(shown.map(({ id }) => id));
  const answer = (request: PairingRequest, allow: boolean) => {
    setProblem(null);
    const devices = client.port(DevicesPort);
    const requestId = request.id;
    goes(requestId, () =>
      allow ? devices.allow({ requestId }) : devices.deny({ requestId }),
    ).catch((failure: unknown) => setProblem(failureWords(failure)));
  };
  return (
    <OverAll onClose={notNow}>
      <View style={styles.scrim}>
        <View style={styles.card} accessibilityViewIsModal>
          <Text style={styles.title} accessibilityRole="header">
            {askTitle(shown.length)}
          </Text>
          {several ? <Text style={styles.warning}>{SEVERAL_ASK}</Text> : null}
          <ScrollView
            style={styles.asking}
            contentContainerStyle={styles.askingRows}
            alwaysBounceVertical={false}
          >
            {shown.map((request) => (
              <View key={request.id} style={styles.request}>
                <Text style={styles.words}>
                  <Text style={styles.name}>{request.name}</Text> ({DEVICE_KIND_WORDS[request.kind]}
                  ) asks to pair. {fromOf(request)}
                </Text>
                {panelWarning(request) === null ? null : (
                  <Text style={styles.warning}>{panelWarning(request)}</Text>
                )}
                <View style={styles.digitsBox}>
                  <Text style={styles.small}>It should show the same digits:</Text>
                  <Text style={styles.digits}>
                    {request.code.slice(0, 3)} {request.code.slice(3)}
                  </Text>
                </View>
                <View style={styles.buttons}>
                  <Button
                    label="Deny"
                    accessibilityLabel={several ? `Deny ${request.name}` : "Deny"}
                    disabled={answered.size > 0}
                    onPress={() => answer(request, false)}
                  />
                  <Button
                    label="Allow"
                    primary
                    accessibilityLabel={several ? `Allow ${request.name}` : "Allow"}
                    disabled={answered.size > 0}
                    onPress={() => answer(request, true)}
                  />
                </View>
              </View>
            ))}
          </ScrollView>
          <Text style={styles.small}>
            Once paired, a device can use the app as you: your chats, files and settings. Allow only
            if the digits match and you just asked on that device. Deny turns it down; it can ask
            again.
          </Text>
          {problem === null ? null : (
            <Text style={styles.problem} accessibilityRole="alert">
              {problem}
            </Text>
          )}
          <Pressable accessibilityRole="button" onPress={notNow} hitSlop={8}>
            <Text style={styles.notNow}>Not now (it waits in Settings → App → Devices)</Text>
          </Pressable>
        </View>
      </View>
    </OverAll>
  );
}

/** A sheet of its own over what is open, as soon as iOS shows one. */
function OverAll({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const { tries, onShow } = useUntilShown();
  return (
    <Modal
      key={tries}
      visible
      transparent
      animationType="fade"
      onRequestClose={onClose}
      onShow={onShow}
    >
      {children}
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
    maxHeight: "88%",
    gap: 12,
    padding: 20,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  // As tall as its rows, and shorter once they do not fit: the words and buttons under it stay in view.
  asking: { flexGrow: 0, flexShrink: 1 },
  askingRows: { gap: 18 },
  request: { gap: 10 },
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
