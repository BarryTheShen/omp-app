/**
 * A sign-in's page, as the web's `SignInPage`, wherever its question is answered: a chat, the dashboard, Settings. One
 * that ends on the server's own computer (`endsOnServer`) opens there first, in the app's own browser, live on the phone
 * (`SignInHere`): nothing is copied back, and it opens from wherever the phone is. The other way, or the only one where
 * the server has no such browser: Safari, or its address copied, with what to bring back and the box that goes in
 * (`children`).
 */
import type { AppClient } from "@omp-app/client";
import { type SignInLink, signInWord } from "@omp-app/contracts/chat-host";
import * as Clipboard from "expo-clipboard";
import { type ComponentType, type ReactNode, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { SIGN_IN_HERE, useServerBrowser } from "../../ui/src/chat/signInHere";
import { COPY_BACK_STEPS, endsOnServer, signInHref } from "../../ui/src/chat/signInHref";
import { COPIED_FOR_MS, usePassing } from "../../ui/src/usePassing";
import { Icon } from "./chrome";
import { kit } from "./dashboard/kit";
import { SignInHere } from "./SignInHere";
import { colors } from "./theme";

/** The buttons of where the page is: a chat's card and Settings each have their own. */
export type PressButton = ComponentType<{
  label: string;
  primary?: boolean;
  disabled?: boolean;
  onPress: () => void;
}>;

export function SignInPage({
  client,
  link,
  instructions,
  Press,
  onCancel,
  children,
}: {
  client: AppClient;
  link: SignInLink;
  instructions?: string | undefined;
  Press: PressButton;
  /** Cancel beside Sign in here, where nothing else on the card cancels it (`children` has its own). */
  onCancel?: (() => void) | undefined;
  children?: ReactNode;
}) {
  const bringsBack = endsOnServer(link.url);
  const here = useServerBrowser(client, bringsBack) !== false && bringsBack;
  const [live, setLive] = useState(false);
  const [other, setOther] = useState(false);
  const inSafari = (
    <InSafari link={link} instructions={instructions} bringsBack={bringsBack} Press={Press}>
      {children}
    </InSafari>
  );
  if (!here) return inSafari;
  return (
    <View style={styles.page}>
      <View style={styles.buttons}>
        <Press label={SIGN_IN_HERE.button} primary onPress={() => setLive(true)} />
        {onCancel === undefined || other ? null : <Press label="Cancel" onPress={onCancel} />}
      </View>
      <Text style={kit.muted}>{SIGN_IN_HERE.words}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: other }}
        onPress={() => setOther(!other)}
        style={({ pressed }) => [styles.other, pressed && styles.pressed]}
      >
        <Icon name={other ? "chevron.down" : "chevron.right"} size={12} color={colors.muted} />
        <Text style={kit.muted}>{SIGN_IN_HERE.other}</Text>
      </Pressable>
      {other ? inSafari : null}
      {live ? (
        <SignInHere
          client={client}
          url={link.url}
          name={signInWord(link.name)}
          onClose={() => setLive(false)}
        />
      ) : null}
    </View>
  );
}

function InSafari({
  link,
  instructions,
  bringsBack,
  Press,
  children,
}: {
  link: SignInLink;
  instructions: string | undefined;
  bringsBack: boolean;
  Press: PressButton;
  children: ReactNode;
}) {
  const [copied, setCopied] = usePassing(COPIED_FOR_MS);
  const href = signInHref(link.url);
  return (
    <View style={styles.page}>
      {bringsBack ? (
        COPY_BACK_STEPS.map((step, at) => (
          <Text key={step} style={kit.muted}>
            {at + 1}. {step}
          </Text>
        ))
      ) : instructions === undefined ? null : (
        <Text style={kit.muted}>{instructions}</Text>
      )}
      {href === null ? (
        <Text selectable style={kit.muted}>
          {link.name}'s sign-in address cannot be opened because it is not a web page: {link.url}
        </Text>
      ) : null}
      <View style={styles.buttons}>
        {href === null ? null : (
          <Press label="Open the sign-in page" primary onPress={() => void Linking.openURL(href)} />
        )}
        <Press
          label={copied ?? "Copy link"}
          onPress={() => void Clipboard.setStringAsync(link.url).then(() => setCopied("Copied"))}
        />
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { gap: 8 },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  other: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 },
  pressed: { opacity: 0.6 },
});
