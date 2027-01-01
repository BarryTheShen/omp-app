/**
 * Over the message box: the sign-in the chat's model needs ends within days, and can be made again now, with nothing
 * stopped (the web app's `SignInSoonStrip`). `hidden` while the chat asks something, the sign-in's own page among it.
 */
import { asSentence } from "@omp-app/contracts";
import { memo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSignInSoon } from "../../ui/src/chat/signInSoon";
import { useBoxSized } from "./boxSized";
import type { NativeChat } from "./chat";
import { colors } from "./theme";

export const SignInSoonStrip = memo(function SignInSoonStrip({
  chat,
  provider,
  hidden,
}: {
  chat: NativeChat;
  /** omp's id of the provider the chat's model is of. */
  provider: string | undefined;
  hidden: boolean;
}) {
  const soon = useSignInSoon(chat.client, provider);
  const [signingIn, setSigningIn] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useBoxSized();
  if (soon === null || hidden) return null;
  const signIn = (): void => {
    setSigningIn(true);
    setProblem(null);
    chat
      .signBackIn(soon.name)
      .then((signedIn) => {
        if (signedIn) soon.done();
      })
      .catch((failure: unknown) =>
        setProblem(
          `Could not sign in. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`,
        ),
      )
      .finally(() => setSigningIn(false));
  };
  return (
    <View style={styles.strip}>
      <Text style={styles.words}>
        <Text style={styles.what}>{`${soon.name}'s sign-in expires ${soon.left}.`}</Text>
        {" Chats that use it then stop."}
      </Text>
      {problem === null ? null : (
        <Text style={styles.problem} accessibilityRole="alert">
          {problem}
        </Text>
      )}
      <View style={styles.buttons}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: signingIn }}
          disabled={signingIn}
          onPress={signIn}
          hitSlop={6}
          style={({ pressed }) => [styles.button, styles.primary, pressed && styles.pressed]}
        >
          <Text style={[styles.label, styles.primaryLabel]}>
            {signingIn ? "Signing in…" : "Sign in again"}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={soon.later}
          hitSlop={6}
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
        >
          <Text style={styles.label}>Later</Text>
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  // The transcript goes on under it, as under the message box: it lets nothing through.
  strip: {
    marginHorizontal: 10,
    marginBottom: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(214,162,74,0.6)",
    backgroundColor: colors.surface,
  },
  words: { color: colors.muted, fontSize: 14, lineHeight: 19 },
  what: { color: colors.text, fontWeight: "600" },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  button: {
    minHeight: 34,
    justifyContent: "center",
    paddingHorizontal: 14,
    borderRadius: 17,
  },
  primary: { backgroundColor: colors.accent },
  pressed: { opacity: 0.7 },
  label: { color: colors.text, fontSize: 14, fontWeight: "500" },
  primaryLabel: { color: colors.onAccent },
  problem: { color: colors.danger, fontSize: 13 },
});
