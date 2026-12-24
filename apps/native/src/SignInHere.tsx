/**
 * A sign-in's page, live, from the app's own browser on the server's computer (`useSignInHere`), over the whole screen:
 * a sheet's own pull down would take the page's scroll. It goes with the question it answers.
 */
import type { AppClient } from "@omp-app/client";
import { useCallback, useState } from "react";
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SIGN_IN_HERE, siteOf, useSignInHere } from "../../ui/src/chat/signInHere";
import { LiveView } from "./BrowserTab";
import { Icon } from "./chrome";
import { kit } from "./dashboard/kit";
import { sayFailure } from "./panelReads";
import { colors } from "./theme";

export function SignInHere({
  client,
  url,
  name,
  onClose,
}: {
  client: AppClient;
  url: string;
  name: string;
  onClose: () => void;
}) {
  const { page, problem } = useSignInHere(client, url);
  const [failed, setFailed] = useState<string | null>(null);
  const fail = useCallback((failure: unknown) => setFailed(sayFailure(failure)), []);
  const insets = useSafeAreaInsets();
  const site = page === null ? null : siteOf(page.url);
  const wrong = problem ?? failed;
  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior="padding"
        style={[styles.screen, { paddingTop: insets.top + 8 }]}
      >
        <View style={styles.head}>
          <Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
            Sign in to {name}
          </Text>
          <Pressable accessibilityRole="button" onPress={onClose} hitSlop={12}>
            <Text style={styles.close}>Close</Text>
          </Pressable>
        </View>
        <View style={styles.about}>
          <Text style={kit.muted}>{SIGN_IN_HERE.live}</Text>
          {site === null ? null : (
            <View style={styles.site}>
              <Icon name="lock" size={11} color={colors.muted} />
              <Text style={styles.siteText} numberOfLines={1}>
                {site}
              </Text>
            </View>
          )}
          {wrong === null ? null : <Text style={kit.problem}>{wrong}</Text>}
        </View>
        {page === null ? (
          <Text style={[kit.muted, styles.about]}>
            {problem === null ? "Opening the page…" : "The page did not open."}
          </Text>
        ) : (
          <LiveView
            key={page.id}
            client={client}
            id={page.id}
            title={page.title}
            onFail={fail}
            below={insets.bottom}
          />
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, gap: 10 },
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 16,
  },
  title: { flex: 1, color: colors.text, fontSize: 17, fontWeight: "600" },
  close: { color: colors.accent, fontSize: 17 },
  about: { gap: 4, paddingHorizontal: 16 },
  site: { flexDirection: "row", alignItems: "center", gap: 5 },
  siteText: { flex: 1, color: colors.text, fontSize: 13 },
});
