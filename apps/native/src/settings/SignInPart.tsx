/**
 * Providers → Sign-in, as the web app's (`apps/ui/src/settings/SignIn.tsx`, `SignInProgress.tsx`): the providers signed
 * in with their accounts (Sign out, Add another account), Sign in to a provider, and while a sign-in runs its page to
 * open in Safari or copy, omp's question answered here, and Cancel sign-in. omp signs in inside a chat: this goes
 * through the chat on screen.
 */

import { asSentence, signInWarning } from "@omp-app/contracts";
import {
  type HostDialogRequest,
  type InputDialog,
  type LoginProvider,
  type ProviderAccount,
  type ProviderAccounts,
  type ProviderAuthSource,
  signInWord,
} from "@omp-app/contracts/chat-host";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { useSignInEnds } from "../../../ui/src/chat/signInSoon";
import { moment } from "../../../ui/src/clock";
import { ownLastSeen } from "../../../ui/src/lastSeen";
import { OMP } from "../../../ui/src/ompName";
import { showSheet } from "../actionSheet";
import type { NativeChat } from "../chat";
import { Button, kit } from "../dashboard/kit";
import { useFocusedOmpChat } from "../focusedChat";
import { SignInPage } from "../SignInPage";
import { colors } from "../theme";
import { Section } from "../UsageTab";
import { Field, failureWords } from "./app/kit";

/** omp's providers and who is signed in, as this phone listed them last. */
const lastProviders = ownLastSeen<readonly LoginProvider[]>("login-providers");

/** A provider's accounts as this phone listed them last: they show at once, and omp's answer replaces them. */
const lastAccounts = (providerId: string) =>
  ownLastSeen<ProviderAccounts>(`login-accounts:${providerId}`);

/** Where a provider's sign-in comes from when it is no stored account, and where to sign out of it. */
function sourceWords(source: ProviderAuthSource): string {
  switch (source.kind) {
    case "env":
      return source.envVar === undefined
        ? "Signed in through an environment variable. Unset the variable to sign out."
        : `Signed in through the environment variable ${source.envVar}. Unset the variable to sign out.`;
    case "config":
      return `Signed in through a key in ${OMP}'s models.yml. Remove the key there to sign out.`;
    case "runtime":
      return `Signed in through the key ${OMP} was started with (--api-key).`;
  }
}

export function SignInPart() {
  const chat = useFocusedOmpChat();
  return (
    <Section title="Sign-in">
      {chat === null ? (
        <Text style={kit.muted}>Open a chat to sign in. The sign-in runs in a chat.</Text>
      ) : (
        <Providers chat={chat} />
      )}
    </Section>
  );
}

function Providers({ chat }: { chat: NativeChat }) {
  const [providers, setProviders] = useState<readonly LoginProvider[] | null>(
    () => lastProviders.get() ?? null,
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const [busy, setBusy] = useState<LoginProvider | null>(null);
  const [changes, setChanges] = useState(0);
  const ends = useSignInEnds(chat.client);
  const read = useCallback(
    () =>
      chat.loginProviders().then(
        (listed) => {
          lastProviders.set(listed);
          setProviders(listed);
        },
        (failure: unknown) => {
          setProviders((shown) => shown ?? []);
          setProblem(`Could not load the providers. ${asSentence(failureWords(failure))}`);
        },
      ),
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
        if (cancelled) setEnded(`Sign-in to ${provider.name} canceled.`);
        else changed();
      })
      .catch((failure: unknown) =>
        setProblem(`Could not sign in to ${provider.name}. ${asSentence(failureWords(failure))}`),
      )
      .finally(() => setBusy(null));
  };
  if (providers === null) return <Text style={kit.muted}>Loading the providers…</Text>;
  const signedIn = providers.filter((provider) => provider.authenticated);
  const choices = providers.filter((provider) => provider.available);
  const choose = (): void =>
    showSheet(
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
          endsAt={ends.find((each) => each.provider === provider.id)?.endsAt}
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
  endsAt,
  onAdd,
  onChanged,
}: {
  chat: NativeChat;
  provider: LoginProvider;
  changes: number;
  /** When its sign-in ends, when the provider says so. */
  endsAt: number | undefined;
  onAdd: (() => void) | null;
  onChanged: () => void;
}) {
  const [accounts, setAccounts] = useState(() => lastAccounts(provider.id).get() ?? null);
  const [problem, setProblem] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  useEffect(() => {
    void changes;
    let current = true;
    chat.providerAccounts(provider.id).then(
      (read) => {
        lastAccounts(provider.id).set(read);
        if (!current) return;
        setAccounts(read);
        setProblem(null);
      },
      (failure: unknown) => {
        if (current)
          setProblem(`Could not load the accounts. ${asSentence(failureWords(failure))}`);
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
        lastAccounts(provider.id).set(after);
        setAccounts(after);
        if (!after.removed) setProblem(`${account.label} was already signed out.`);
        onChanged();
      })
      .catch((failure: unknown) =>
        setProblem(`Could not sign out ${account.label}. ${asSentence(failureWords(failure))}`),
      )
      .finally(() => setSigningOut(false));
  };
  const confirm = (account: ProviderAccount): void =>
    Alert.alert(
      `Sign out ${account.label}?`,
      `Chats stop using this ${provider.name} account. You can sign in to it again here.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Sign out", style: "destructive", onPress: () => signOut(account) },
      ],
    );
  const soon = endsAt !== undefined && signInWarning(endsAt, Date.now()) !== null;
  return (
    <View style={kit.card} accessibilityLabel={provider.name}>
      <View style={kit.row}>
        <Text style={[kit.text, kit.grow]}>{provider.name}</Text>
        <Button
          label={soon ? "Sign in again" : "Add account"}
          disabled={onAdd === null}
          onPress={() => onAdd?.()}
        />
      </View>
      {endsAt === undefined ? null : (
        <Text style={soon ? styles.soon : kit.muted}>
          {`Signed in until ${moment(endsAt)}.${soon ? " Chats that use it then stop." : ""}`}
        </Text>
      )}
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
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <View style={kit.card}>
      {signIn === null ? (
        <Text style={kit.muted}>Starting the sign-in to {name}…</Text>
      ) : (
        <>
          <Text style={styles.name}>Sign in to {signInWord(name)}</Text>
          <SignInPage
            key={signIn.url}
            client={chat.client}
            link={{ url: signIn.url, name }}
            instructions={signIn.instructions}
            Press={Button}
          >
            {question === undefined ? null : (
              <SignInAnswer key={question.id} chat={chat} question={question} />
            )}
          </SignInPage>
        </>
      )}
      <View style={styles.buttons}>
        <Button
          label="Cancel sign-in"
          disabled={cancelling}
          onPress={() => {
            setCancelling(true);
            setProblem(null);
            chat
              .cancelSignIn()
              .catch((failure: unknown) =>
                setProblem(`Could not cancel the sign-in. ${asSentence(failureWords(failure))}`),
              )
              .finally(() => setCancelling(false));
          }}
        />
      </View>
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </View>
  );
}

function SignInAnswer({ chat, question }: { chat: NativeChat; question: SignInQuestion }) {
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
              .catch((failure: unknown) =>
                setProblem(`Could not send your answer. ${asSentence(failureWords(failure))}`),
              )
              .finally(() => setSending(false));
          }}
        />
      </View>
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  soon: { color: colors.warning, fontSize: 14, lineHeight: 20 },
  name: { color: colors.text, fontSize: 15, fontWeight: "600" },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
