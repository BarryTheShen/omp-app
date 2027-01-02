/**
 * A request that failed, as one strip (the web app's `FailureRow`): what omp said, once (a long one in four lines, all
 * of it on a tap), and what to do about it. Retry and Switch model are offered on the chat's last word only. When the
 * app continues the chat by itself, the strip says when, Retry becomes Continue now, and Don't continue leaves the chat
 * stopped.
 */
import { asSentence } from "@omp-app/contracts";
import { type NoModel, noModelOf, type SignedOut, signedOutOf } from "@omp-app/contracts/chat-host";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { createContext, useContext, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useStillSignedOut } from "../../ui/src/chat/useStillSignedOut";
import { atMoment } from "../../ui/src/clock";
import { Icon, type IconName } from "./chrome";
import { colors } from "./theme";

/** What the strip's buttons do: the chat screen's. */
export interface FailureActions {
  /** When the app continues the chat by itself (epoch ms); null when it will not. */
  readonly continuesAt: number | null;
  readonly retry: () => Promise<void>;
  readonly dontContinue: () => Promise<void>;
  readonly switchModel: () => void;
  /**
   * Signs in again to a provider, or an MCP server (`mcp`), the chat says is signed out, by its name; answers whether it
   * is signed in now. Absent in a chat whose program signs in to none.
   */
  readonly signIn?: (name: string, mcp?: boolean) => Promise<boolean>;
  /** Whether a sign-in the chat says is missing still is. */
  readonly isSignInMissing: (what: SignedOut) => Promise<boolean>;
  /** Whether the chat has no model; null until that is known. */
  readonly noModel: boolean | null;
  /** Opens Settings at the sign-in of the chat's program, for a chat without a model; absent as `signIn` is. */
  readonly setUpModel?: () => void;
}

export const FailureContext = createContext<FailureActions | null>(null);

const LONG = 280;
const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/** `tries`: how often it failed, one try after the other. */
interface FailureStripProps {
  readonly error: string;
  readonly latest: boolean;
  readonly tries: number;
}

export function FailureStrip({ error, latest, tries }: FailureStripProps) {
  const noModel = noModelOf(error);
  if (noModel !== null) return <NoModelStrip what={noModel} latest={latest} tries={tries} failed />;
  const signedOut = signedOutOf(error);
  return signedOut === null ? (
    <Failure error={error} latest={latest} tries={tries} />
  ) : (
    <SignedOutStrip what={signedOut} latest={latest} tries={tries} failed />
  );
}

/**
 * A chat nobody is signed in for (the web app's `SignedOutRow`): what is missing, and Sign in, which signs in through
 * this chat (its page comes as the chat's question). `failed`: a turn ended for it, which then goes on by itself. Signed
 * in from anywhere else, such a turn has Continue instead, and a notice goes. An older one, or a subagent's, is one dim line,
 * as is one in a chat that signs in to nothing.
 */
export function SignedOutStrip({
  what,
  latest = true,
  tries = 1,
  failed = false,
  onDismiss,
}: {
  what: SignedOut;
  latest?: boolean;
  tries?: number;
  failed?: boolean;
  onDismiss?: (() => void) | undefined;
}) {
  const actions = useContext(FailureContext);
  const [signingIn, setSigningIn] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const missing = useStillSignedOut(latest ? actions?.isSignInMissing : undefined, what);
  const over = missing === false && !failed;
  useEffect(() => {
    if (over) onDismiss?.();
  }, [over, onDismiss]);
  const signsIn = actions?.signIn;
  if (actions === null || signsIn === undefined || !latest)
    return (
      <Text style={styles.note}>
        The chat stopped here{tries > 1 ? ` ${tries} times` : ""}: {what.title}.
      </Text>
    );
  // A notice says nothing until it is known to hold: one from before a sign-in comes again as the chat opens.
  if (!failed && missing !== true) return null;
  const back = missing === false && !signingIn;
  const retry = (): Promise<void> =>
    actions
      .retry()
      .catch((failure: unknown) => setProblem(`Could not retry. ${asSentence(say(failure))}`));
  const signIn = (): void => {
    setSigningIn(true);
    setProblem(null);
    signsIn(what.name, what.mcp)
      .then((signedIn) => (signedIn && failed ? retry() : undefined))
      .catch((failure: unknown) => setProblem(`Could not sign in. ${asSentence(say(failure))}`))
      .finally(() => setSigningIn(false));
  };
  return (
    <View style={[styles.strip, styles.warns]} accessibilityRole="alert">
      <View style={styles.headRow}>
        <Text style={styles.missing}>
          {back ? `This chat stopped while ${what.name} was signed out` : what.title}
        </Text>
        {onDismiss === undefined ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss"
            onPress={onDismiss}
            hitSlop={12}
          >
            <Icon name="xmark" size={12} color={colors.muted} />
          </Pressable>
        )}
      </View>
      {back ? null : (
        <Text style={styles.what}>
          {what.text}
          {tries > 1 ? ` Tried ${tries} times.` : ""}
        </Text>
      )}
      <View style={styles.buttons}>
        {back ? (
          <Button icon="play.fill" label="Continue" primary onPress={() => void retry()} />
        ) : (
          <Button
            icon="person.badge.key"
            label={signingIn ? "Signing in…" : "Sign in"}
            primary
            disabled={signingIn}
            onPress={signIn}
          />
        )}
        {failed && !back ? (
          <Button icon="arrow.counterclockwise" label="Retry" onPress={() => void retry()} />
        ) : null}
        {what.mcp ? null : (
          <Button icon="arrow.triangle.swap" label="Switch model" onPress={actions.switchModel} />
        )}
      </View>
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
    </View>
  );
}

/**
 * A chat with no model, as nobody is signed in to a provider for its program (the web app's `NoModelRow`): Sign in, which
 * opens Settings at that program's sign-in. Once the chat has a model, a turn that stopped for want of one (`failed`) has
 * Continue instead, and a notice goes. An older one, or a subagent's, is one dim line.
 */
export function NoModelStrip({
  what,
  latest = true,
  tries = 1,
  failed = false,
  onDismiss,
}: {
  what: NoModel;
  latest?: boolean;
  tries?: number;
  failed?: boolean;
  onDismiss?: (() => void) | undefined;
}) {
  const actions = useContext(FailureContext);
  const [problem, setProblem] = useState<string | null>(null);
  const missing = actions?.noModel ?? null;
  const over = missing === false && !failed;
  useEffect(() => {
    if (over) onDismiss?.();
  }, [over, onDismiss]);
  const setUp = actions?.setUpModel;
  if (actions === null || setUp === undefined || !latest)
    return (
      <Text style={styles.note}>
        The chat stopped here{tries > 1 ? ` ${tries} times` : ""}: {what.title}.
      </Text>
    );
  // A notice from before a sign-in comes again as the chat opens.
  if (!failed && missing !== true) return null;
  const back = missing === false;
  return (
    <View style={[styles.strip, styles.warns]} accessibilityRole="alert">
      <View style={styles.headRow}>
        <Text style={styles.missing}>
          {back ? "This chat stopped because it had no model" : what.title}
        </Text>
        {onDismiss === undefined ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss"
            onPress={onDismiss}
            hitSlop={12}
          >
            <Icon name="xmark" size={12} color={colors.muted} />
          </Pressable>
        )}
      </View>
      {back ? null : <Text style={styles.what}>{what.text}</Text>}
      <View style={styles.buttons}>
        {back ? (
          <Button
            icon="play.fill"
            label="Continue"
            primary
            onPress={() => {
              setProblem(null);
              actions
                .retry()
                .catch((failure: unknown) =>
                  setProblem(`Could not continue. ${asSentence(say(failure))}`),
                );
            }}
          />
        ) : (
          <Button icon="person.badge.key" label="Sign in" primary onPress={setUp} />
        )}
      </View>
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
    </View>
  );
}

function Failure({ error, latest, tries }: FailureStripProps) {
  const actions = useContext(FailureContext);
  const [whole, setWhole] = useState(false);
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const long = error.length > LONG;
  const continuesAt = actions?.continuesAt ?? null;
  const continuing = latest && continuesAt !== null;
  const run = (what: string, action: () => Promise<void>) => {
    setProblem(null);
    action().catch((failure: unknown) => setProblem(`${what}: ${say(failure)}`));
  };
  return (
    <View style={styles.strip} accessibilityRole="alert">
      <Text style={styles.head}>The request failed{tries > 1 ? ` ${tries} times` : ""}</Text>
      <Text style={styles.error} numberOfLines={long && !whole ? 4 : undefined} selectable>
        {error}
      </Text>
      {long ? (
        <Pressable accessibilityRole="button" onPress={() => setWhole(!whole)} hitSlop={8}>
          <Text style={styles.link}>{whole ? "Show less" : "Show all"}</Text>
        </Pressable>
      ) : null}
      {continuing ? (
        <View style={styles.continues}>
          <Icon name="clock" size={13} color={colors.muted} />
          <Text style={styles.note}>Continues automatically {atMoment(continuesAt)}.</Text>
        </View>
      ) : null}
      <View style={styles.buttons}>
        {latest && actions !== null ? (
          <Button
            icon="arrow.counterclockwise"
            label={continuing ? "Continue now" : "Retry"}
            strong
            onPress={() => run("Could not retry", actions.retry)}
          />
        ) : null}
        {continuing && actions !== null ? (
          <Button
            label="Do not continue"
            onPress={() =>
              run("Could not cancel. The chat will still continue", actions.dontContinue)
            }
          />
        ) : null}
        {latest && actions !== null ? (
          <Button icon="arrow.triangle.swap" label="Switch model" onPress={actions.switchModel} />
        ) : null}
        <Button
          icon="doc.on.doc"
          label={copied ? "Copied" : "Copy error"}
          onPress={() => {
            void Clipboard.setStringAsync(error).then(() => {
              setCopied(true);
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            });
          }}
        />
      </View>
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
    </View>
  );
}

function Button({
  icon,
  label,
  strong = false,
  primary = false,
  disabled = false,
  onPress,
}: {
  icon?: IconName;
  label: string;
  strong?: boolean;
  /** The one to press: in the app's own colour. */
  primary?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const ink = primary ? colors.onAccent : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        strong && styles.strong,
        primary && styles.primary,
        (pressed || disabled) && styles.pressed,
      ]}
    >
      {icon === undefined ? null : <Icon name={icon} size={13} color={ink} />}
      <Text style={[styles.buttonText, { color: ink }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  strip: {
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(229,118,107,0.45)",
    backgroundColor: "rgba(229,118,107,0.07)",
  },
  warns: {
    borderColor: "rgba(214,162,74,0.45)",
    backgroundColor: "rgba(214,162,74,0.07)",
  },
  headRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  missing: { flex: 1, color: colors.text, fontSize: 15, fontWeight: "600" },
  what: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  head: { color: colors.danger, fontSize: 13, fontWeight: "600" },
  error: { color: colors.text, fontSize: 15, lineHeight: 21 },
  link: { color: colors.accent, fontSize: 14 },
  continues: { flexDirection: "row", alignItems: "center", gap: 6 },
  note: { color: colors.muted, fontSize: 13, flex: 1 },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  button: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 18,
    backgroundColor: colors.surface,
  },
  strong: { backgroundColor: colors.border },
  primary: { backgroundColor: colors.accent },
  pressed: { opacity: 0.7 },
  buttonText: { color: colors.text, fontSize: 14, fontWeight: "500" },
  problem: { color: colors.danger, fontSize: 13 },
});
