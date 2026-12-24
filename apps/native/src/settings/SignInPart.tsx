/**
 * Providers → Sign-in, as the web app's (`apps/ui/src/settings/SignIn.tsx`, `SignInProgress.tsx`): the providers signed
 * in with their accounts (Sign out, Add another account), Sign in to a provider, and while a sign-in runs its page to
 * open in Safari or copy, omp's question answered here, and Cancel sign-in. omp signs in inside a chat: this goes
 * through the chat on screen.
 */
import type {
  HostDialogRequest,
  InputDialog,
  LoginProvider,
  ProviderAccount,
  ProviderAccounts,
  ProviderAuthSource,
} from "@omp-app/contracts/chat-host";
import * as Clipboard from "expo-clipboard";
import { type ReactNode, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { ActionSheetIOS, Alert, Linking, StyleSheet, Text, View } from "react-native";
import { signInHref } from "../../../ui/src/chat/signInHref";
import type { NativeChat } from "../chat";
import { Button, kit } from "../dashboard/kit";
import { useFocusedChat } from "../focusedChat";
import { SignInWords } from "../SignInWords";
import { colors } from "../theme";
import { Section } from "../UsageTab";
import { Field, failureWords } from "./app/kit";

/** Where a provider's sign-in comes from when it is no stored account, and where to sign out of it. */
function sourceWords(source: ProviderAuthSource): string {
  switch (source.kind) {
    case "env":
      return source.envVar === undefined
        ? "Signed in through an environment variable: unset it to sign out."
        : `Signed in through the environment variable ${source.envVar}: unset it to sign out.`;
    case "config":
      return "Signed in through a key in omp's models.yml: remove it there to sign out.";
    case "runtime":
      return "Signed in through the key omp was started with (--api-key).";
  }
}

export function SignInPart() {
  const chat = useFocusedChat();
  return (
    <Section title="Sign-in">
      {chat === null ? (
        <Text style={kit.muted}>Open a chat to sign in: omp signs in inside a chat.</Text>
      ) : (
        <Providers chat={chat} />
      )}
    </Section>
  );
}

function Providers({ chat }: { chat: NativeChat }) {
  const [providers, setProviders] = useState<readonly LoginProvider[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const [busy, setBusy] = useState<LoginProvider | null>(null);
  const [changes, setChanges] = useState(0);
  const read = useCallback(
    () =>
      chat.loginProviders().then(setProviders, (failure: unknown) => {
        setProviders((shown) => shown ?? []);
        setProblem(`omp could not list its providers: ${failureWords(failure)}`);
      }),
    [chat],
  );
  useEffect(() => {
    void read();
  }, [read]);
  const changed = useCallback(() => {
    setChanges((count) => count + 1);
    void read();
  }, [read]);
  const login = (provider: LoginProvider): void => {
    setBusy(provider);
    setProblem(null);
    setEnded(null);
    chat
      .login(provider.id)
      .then(({ cancelled }) => {
        if (cancelled) setEnded(`Sign-in to ${provider.name} cancelled.`);
        else changed();
      })
      .catch((failure: unknown) =>
        setProblem(`Could not sign in to ${provider.name}: ${failureWords(failure)}`),
      )
      .finally(() => setBusy(null));
  };
  if (providers === null) return <Text style={kit.muted}>Reading omp's providers…</Text>;
  const signedIn = providers.filter((provider) => provider.authenticated);
  const choices = providers.filter((provider) => provider.available);
  const choose = (): void =>
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: "Sign in to a provider",
        options: [...choices.map((provider) => provider.name), "Cancel"],
        cancelButtonIndex: choices.length,
      },
      (index) => {
        const provider = choices[index];
        if (provider !== undefined) login(provider);
      },
    );
  return (
    <View style={{ gap: 10 }}>
      {signedIn.map((provider) => (
        <AccountsRow
          key={provider.id}
          chat={chat}
          provider={provider}
          changes={changes}
          onAdd={busy === null ? () => login(provider) : null}
          onChanged={changed}
        />
      ))}
      {choices.length > 0 ? (
        <View style={kit.row}>
          <Button
            label={busy === null ? "Sign in to a provider…" : "Waiting…"}
            disabled={busy !== null}
            onPress={choose}
          />
        </View>
      ) : null}
      {busy === null ? null : <SignInProgress chat={chat} name={busy.name} />}
      {ended !== null && busy === null ? <Text style={kit.muted}>{ended}</Text> : null}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </View>
  );
}

function AccountsRow({
  chat,
  provider,
  changes,
  onAdd,
  onChanged,
}: {
  chat: NativeChat;
  provider: LoginProvider;
  changes: number;
  onAdd: (() => void) | null;
  onChanged: () => void;
}) {
  const [accounts, setAccounts] = useState<ProviderAccounts | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  useEffect(() => {
    void changes;
    let current = true;
    chat.providerAccounts(provider.id).then(
      (read) => {
        if (!current) return;
        setAccounts(read);
        setProblem(null);
      },
      (failure: unknown) => {
        if (current) setProblem(`omp could not list the accounts: ${failureWords(failure)}`);
      },
    );
    return () => {
      current = false;
    };
  }, [chat, provider.id, changes]);
  const signOut = (account: ProviderAccount): void => {
    setSigningOut(true);
    setProblem(null);
    chat
      .logoutAccount(provider.id, account.credentialId)
      .then((after) => {
        setAccounts(after);
        if (!after.removed) setProblem(`${account.label} was signed out already.`);
        onChanged();
      })
      .catch((failure: unknown) =>
        setProblem(`Could not sign ${account.label} out: ${failureWords(failure)}`),
      )
      .finally(() => setSigningOut(false));
  };
  const confirm = (account: ProviderAccount): void =>
    Alert.alert(
      `Sign out ${account.label}?`,
      `omp stops using this ${provider.name} account in every chat. You can sign in to it again here.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Sign out", style: "destructive", onPress: () => signOut(account) },
      ],
    );
  return (
    <View style={kit.card} accessibilityLabel={provider.name}>
      <View style={kit.row}>
        <Text style={[kit.text, kit.grow]}>{provider.name}</Text>
        <Button label="Add another account" disabled={onAdd === null} onPress={() => onAdd?.()} />
      </View>
      {accounts === null ? null : (
        <>
          {accounts.accounts.map((account) => (
            <View key={account.credentialId} style={kit.row}>
              <Text style={[kit.muted, kit.grow]} numberOfLines={1}>
                {account.label}
                {account.active ? " · in use" : ""}
              </Text>
              <Button
                label="Sign out"
                accessibilityLabel={`Sign out ${account.label}`}
                disabled={signingOut}
                onPress={() => confirm(account)}
              />
            </View>
          ))}
          {accounts.accounts.length === 0 ? (
            <Text style={kit.muted}>
              {accounts.otherSource === undefined
                ? "Signed in."
                : sourceWords(accounts.otherSource)}
            </Text>
          ) : accounts.otherSource === undefined ? null : (
            <Text style={kit.muted}>{sourceWords(accounts.otherSource)}</Text>
          )}
        </>
      )}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </View>
  );
}

type SignInQuestion = Extract<HostDialogRequest, { readonly method: "ui.input" }> & {
  readonly params: InputDialog & { readonly signIn: NonNullable<InputDialog["signIn"]> };
};

function isSignInQuestion(request: HostDialogRequest): request is SignInQuestion {
  return request.method === "ui.input" && request.params.signIn !== undefined;
}

/**
 * A sign-in while it runs: its page to open in Safari or copy, omp's question (also in the chat), and Cancel sign-in.
 * Also used by MCP servers' Sign in again.
 */
export function SignInProgress({ chat, name }: { chat: NativeChat; name: string }) {
  const { signIn, requests } = useSyncExternalStore(chat.store.subscribe, chat.store.getSnapshot);
  const question = requests.find(isSignInQuestion);
  const [cancelling, setCancelling] = useState(false);
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const href = signIn === null ? null : signInHref(signIn.url);
  const cancel = (
    <Button
      label="Cancel sign-in"
      disabled={cancelling}
      onPress={() => {
        setCancelling(true);
        setProblem(null);
        chat
          .cancelSignIn()
          .catch((failure: unknown) => setProblem(`Not cancelled: ${failureWords(failure)}`))
          .finally(() => setCancelling(false));
      }}
    />
  );
  return (
    <View style={kit.card}>
      {signIn === null ? (
        <Text style={kit.muted}>Starting the sign-in to {name}…</Text>
      ) : (
        <>
          <Text style={styles.name}>Sign in to {name}</Text>
          <SignInWords url={signIn.url} instructions={signIn.instructions} />
          {href === null ? (
            <Text selectable style={kit.muted}>
              {name}'s sign-in address is not a web page the app opens: {signIn.url}
            </Text>
          ) : null}
          <View style={styles.buttons}>
            {href === null ? null : (
              <Button
                label="Open the sign-in page"
                primary
                onPress={() => void Linking.openURL(href)}
              />
            )}
            <Button
              label={copied ? "Copied" : "Copy link"}
              onPress={() => {
                void Clipboard.setStringAsync(signIn.url).then(() => setCopied(true));
              }}
            />
          </View>
        </>
      )}
      {question === undefined ? (
        <View style={styles.buttons}>{cancel}</View>
      ) : (
        <SignInAnswer key={question.id} chat={chat} question={question} cancel={cancel} />
      )}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </View>
  );
}

function SignInAnswer({
  chat,
  question,
  cancel,
}: {
  chat: NativeChat;
  question: SignInQuestion;
  cancel: ReactNode;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <View style={{ gap: 6 }}>
      <Field
        label={question.params.title}
        value={text}
        placeholder={question.params.placeholder}
        onChangeText={setText}
      />
      <View style={styles.buttons}>
        <Button
          label="Finish sign-in"
          primary
          disabled={sending || text.trim() === ""}
          onPress={() => {
            setSending(true);
            setProblem(null);
            chat
              .answer(question.id, { value: text.trim() })
              .catch((failure: unknown) => setProblem(`Not sent: ${failureWords(failure)}`))
              .finally(() => setSending(false));
          }}
        />
        {cancel}
      </View>
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  name: { color: colors.text, fontSize: 15, fontWeight: "600" },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
