/**
 * Providers → Sign-in, as the web app's (`apps/ui/src/settings/SignIn.tsx`, `SignInProgress.tsx`): the providers signed
 * in with their accounts (Sign out, Add another account), Sign in to a provider, and while a sign-in runs its page to
 * open in Safari or copy, omp's question answered here, and Cancel sign-in. omp signs in inside a chat: this goes
 * through the chat on screen. Another program's goes through a chat of Settings' own (`ProgramSignIns.tsx`).
 */

import type { AppClient } from "@omp-app/client";
import { asSentence, signInWarning } from "@omp-app/contracts";
import {
  type InputDialog,
  type LoginProvider,
  type ProviderAccount,
  type ProviderAccounts,
  type ProviderAuthSource,
  type SelectDialog,
  signInWord,
} from "@omp-app/contracts/chat-host";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { useSignInEnds } from "../../../ui/src/chat/signInSoon";
import { moment } from "../../../ui/src/clock";
import { ownLastSeen } from "../../../ui/src/lastSeen";
import { OMP } from "../../../ui/src/ompName";
import { openAChat } from "../../../ui/src/settings/openAChat";
import {
  type SignInProgram,
  type SignsIn,
  signInQuestion,
} from "../../../ui/src/settings/programSignIn";
import { showSheet } from "../actionSheet";
import { Button, kit } from "../dashboard/kit";
import { useFocusedOmpChat } from "../focusedChat";
import { SignInPage } from "../SignInPage";
import { colors } from "../theme";
import { Section } from "../UsageTab";
import { Field, failureWords } from "./app/kit";

/** What this phone keeps of a program's sign-ins has its id in the name, omp's none. */
const ofProgram = (what: string, program: string | undefined): string =>
  program === undefined ? what : `${what}:${program}`;

/** A program's providers and who is signed in, as this phone listed them last. */
const lastProviders = (program: string | undefined) =>
  ownLastSeen<readonly LoginProvider[]>(ofProgram("login-providers", program));

/** A provider's accounts as this phone listed them last: they show at once, and the program's answer replaces them. */
const lastAccounts = (program: string | undefined, providerId: string) =>
  ownLastSeen<ProviderAccounts>(`${ofProgram("login-accounts", program)}:${providerId}`);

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

export function SignInPart({ client }: { client: AppClient }) {
  const chat = useFocusedOmpChat();
  return (
    <Section title="Sign-in">
      {chat === null ? (
        <Text style={kit.muted}>{openAChat(client, "sign in. The sign-in runs in a chat.")}</Text>
      ) : (
        <Providers chat={chat} />
      )}
    </Section>
  );
}

/** The providers signed in to and a choice of any to sign in to, in `chat`; `program`: whose, for omp's none. */
export function Providers({ chat, program }: { chat: SignsIn; program?: SignInProgram }) {
  const whose = program?.id;
  const [providers, setProviders] = useState<readonly LoginProvider[] | null>(
    () => lastProviders(whose).get() ?? null,
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const [busy, setBusy] = useState<LoginProvider | null>(null);
  const [changes, setChanges] = useState(0);
  // omp's alone: another program's sign-in to the same provider is another one.
  const ends = useSignInEnds(chat.client);
  const read = useCallback(
    () =>
      chat.loginProviders().then(
        (listed) => {
          lastProviders(whose).set(listed);
          setProviders(listed);
        },
        (failure: unknown) => {
          setProviders((shown) => shown ?? []);
          setProblem(`Could not load the providers. ${asSentence(failureWords(failure))}`);
        },
      ),
    [chat, whose],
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
          program={program}
          endsAt={
            program === undefined
              ? ends.find((each) => each.provider === provider.id)?.endsAt
              : undefined
          }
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
      {busy === null ? null : (
        <SignInProgress chat={chat} name={busy.name} own={program !== undefined} />
      )}
      {ended !== null && busy === null ? <Text style={kit.muted}>{ended}</Text> : null}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </View>
  );
}

function AccountsRow({
  chat,
  provider,
  program,
  changes,
  endsAt,
  onAdd,
  onChanged,
}: {
  chat: SignsIn;
  provider: LoginProvider;
  program: SignInProgram | undefined;
  changes: number;
  /** When its sign-in ends, when the provider says so. */
  endsAt: number | undefined;
  onAdd: (() => void) | null;
  onChanged: () => void;
}) {
  const whose = program?.id;
  const [accounts, setAccounts] = useState(() => lastAccounts(whose, provider.id).get() ?? null);
  const [problem, setProblem] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  useEffect(() => {
    void changes;
    let current = true;
    chat.providerAccounts(provider.id).then(
      (read) => {
        lastAccounts(whose, provider.id).set(read);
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
  }, [chat, whose, provider.id, changes]);
  const signOut = (account: ProviderAccount): void => {
    setSigningOut(true);
    setProblem(null);
    chat
      .logoutAccount(provider.id, account.credentialId)
      .then((after) => {
        lastAccounts(whose, provider.id).set(after);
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
          label={soon || program?.severalAccounts === false ? "Sign in again" : "Add account"}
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
                {program !== undefined
                  ? // (The chat another program's sign-in runs in is nobody's.)
                    ` · ${account.detail}`
                  : account.active
                    ? " · in use"
                    : ""}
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

/**
 * A sign-in while it runs: its page to open in Safari or copy, its question (omp's is also in the chat), and Cancel
 * sign-in. Also used by MCP servers' Sign in again. `own`: it runs in a chat of Settings' own, whose every question is
 * the sign-in's.
 */
export function SignInProgress({
  chat,
  name,
  own = false,
}: {
  chat: SignsIn;
  name: string;
  own?: boolean;
}) {
  const { signIn, requests, toast } = useSyncExternalStore(
    chat.store.subscribe,
    chat.store.getSnapshot,
  );
  const question = signInQuestion(requests, own);
  const asked =
    question === undefined ? null : <Asked key={question.id} chat={chat} question={question} />;
  /** A page's own question goes with the page. */
  const ofPage = question?.method === "ui.input" && question.params.signIn !== undefined;
  const [cancelling, setCancelling] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <View style={kit.card}>
      {signIn === null && asked === null ? (
        <Text style={kit.muted}>Starting the sign-in to {name}…</Text>
      ) : (
        <Text style={styles.name}>Sign in to {signInWord(name)}</Text>
      )}
      {signIn === null ? null : (
        <SignInPage
          key={signIn.url}
          client={chat.client}
          link={{ url: signIn.url, name }}
          instructions={signIn.instructions}
          Press={Button}
        >
          {ofPage ? asked : null}
        </SignInPage>
      )}
      {signIn !== null && ofPage ? null : asked}
      {own && toast?.tone === "info" ? <Text style={kit.muted}>{toast.text}</Text> : null}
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

/** The sign-in's question: a choice, answered by a press, or a field. */
function Asked({
  chat,
  question,
}: {
  chat: SignsIn;
  question: NonNullable<ReturnType<typeof signInQuestion>>;
}) {
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const answer = (value: string): void => {
    setSending(true);
    setProblem(null);
    chat
      .answer(question.id, { value })
      .catch((failure: unknown) =>
        setProblem(`Could not send your answer. ${asSentence(failureWords(failure))}`),
      )
      .finally(() => setSending(false));
  };
  return (
    <View style={{ gap: 6 }}>
      {question.method === "ui.select" ? (
        <Choices asked={question.params} sending={sending} onAnswer={answer} />
      ) : (
        <Box asked={question.params} sending={sending} onAnswer={answer} />
      )}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </View>
  );
}

function Choices({
  asked: { title, options, optionDetails },
  sending,
  onAnswer,
}: {
  asked: SelectDialog;
  sending: boolean;
  onAnswer: (value: string) => void;
}) {
  return (
    <>
      <Text style={kit.text}>{title}</Text>
      {options.map((option, at) => {
        const description = optionDetails?.[at]?.description;
        return (
          <View key={option} style={styles.choice}>
            <Button label={option} disabled={sending} onPress={() => onAnswer(option)} />
            {description === undefined ? null : <Text style={kit.muted}>{description}</Text>}
          </View>
        );
      })}
    </>
  );
}

/** What it asks, a field, and Finish sign-in. */
function Box({
  asked: { title, placeholder, signIn, secret },
  sending,
  onAnswer,
}: {
  asked: InputDialog;
  sending: boolean;
  onAnswer: (value: string) => void;
}) {
  const [text, setText] = useState("");
  // One that comes before any page may say what leaving it empty stands for.
  const needed = signIn !== undefined || secret === true;
  return (
    <>
      <Field
        label={title}
        value={text}
        placeholder={placeholder}
        secureTextEntry={secret === true}
        onChangeText={setText}
      />
      <View style={styles.buttons}>
        <Button
          label={needed ? "Finish sign-in" : "Continue"}
          primary
          disabled={sending || (needed && text.trim() === "")}
          onPress={() => onAnswer(text.trim())}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  soon: { color: colors.warning, fontSize: 14, lineHeight: 20 },
  name: { color: colors.text, fontSize: 15, fontWeight: "600" },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  choice: { alignItems: "flex-start", gap: 2 },
});
