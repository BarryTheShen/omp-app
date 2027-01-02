import type { AppClient } from "@omp-app/client";
import { asSentence, signInWarning } from "@omp-app/contracts";
import type {
  LoginProvider,
  ProviderAccount,
  ProviderAccounts,
  ProviderAuthSource,
} from "@omp-app/contracts/chat-host";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ChatController } from "../chat/controller";
import { OMP_ID } from "../chat/newChatsOn";
import { useSignInEnds } from "../chat/signInSoon";
import { moment } from "../clock";
import { ownLastSeen } from "../lastSeen";
import { OMP } from "../ompName";
import { openAChat } from "./openAChat";
import { type SignInProgram, type SignsIn, signInAnchor } from "./programSignIn";
import { SignInProgress } from "./SignInProgress";

const words = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/** A program's providers and who is signed in, as this device listed them last; without a program omp's. */
const lastProviders = (program: SignInProgram | undefined) =>
  ownLastSeen<readonly LoginProvider[]>(
    program === undefined ? "login-providers" : `login-providers:${program.id}`,
  );

/** A provider's accounts as this device listed them last: they show at once, and the program's answer replaces them. */
const lastAccounts = (program: SignInProgram | undefined, providerId: string) =>
  ownLastSeen<ProviderAccounts>(
    `login-accounts:${program === undefined ? "" : `${program.id}/`}${providerId}`,
  );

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

/**
 * Sign-in to omp's providers, at the top of the Providers tab. omp signs in inside a chat, so this goes through the
 * focused chat: its page to open or copy shows here, a code or an address it asks for is answered here (or in the
 * chat, where the same question shows with the page), and Cancel sign-in stops it (#2784).
 */
export function SignIn({
  client,
  controller,
}: {
  readonly client: AppClient;
  readonly controller: ChatController | null;
}): ReactNode {
  return (
    <section id={signInAnchor(OMP_ID)} aria-label="Sign-in" className="mt-6">
      <h3 className="text-xs font-medium text-t3">Sign-in</h3>
      {controller === null ? (
        <p className="mt-2 text-sm text-t3">
          {openAChat(client, "sign in. The sign-in runs in a chat.")}
        </p>
      ) : (
        <Providers controller={controller} />
      )}
    </section>
  );
}

/** The providers signed in to and a choice of any to sign in to, in the chat `controller`; `program`: whose, for omp's none. */
export function Providers({
  controller,
  program,
}: {
  readonly controller: SignsIn;
  readonly program?: SignInProgram;
}): ReactNode {
  const [providers, setProviders] = useState<readonly LoginProvider[] | null>(
    () => lastProviders(program).get() ?? null,
  );
  const [problem, setProblem] = useState<string | null>(null);
  /** How the last sign-in ended, when it was cancelled. */
  const [ended, setEnded] = useState<string | null>(null);
  /** The provider being signed in to. */
  const [busy, setBusy] = useState<LoginProvider | null>(null);
  /** The provider chosen to sign in to next. */
  const [choice, setChoice] = useState<string | null>(null);
  /** Counts the sign-ins and sign-outs, so each signed-in provider reads its accounts again after one. */
  const [changes, setChanges] = useState(0);
  // omp's alone: another program's sign-in to the same provider is another one.
  const ends = useSignInEnds(controller.client);
  // Until the read answers, the list shown last; a read that fails keeps it, and says so.
  const read = useCallback(
    () =>
      controller.loginProviders().then(
        (listed) => {
          lastProviders(program).set(listed);
          setProviders(listed);
        },
        (failure: unknown) => {
          setProviders((shown) => shown ?? []);
          setProblem(`Could not load the providers. ${asSentence(words(failure))}`);
        },
      ),
    [controller, program],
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
    controller
      .login(provider.id)
      .then(({ cancelled }) => {
        if (cancelled) setEnded(`Sign-in to ${provider.name} canceled.`);
        else changed();
      })
      .catch((failure: unknown) =>
        setProblem(`Could not sign in to ${provider.name}. ${asSentence(words(failure))}`),
      )
      .finally(() => setBusy(null));
  };
  if (providers === null) return <p className="mt-2 text-sm text-t3">Loading the providers…</p>;
  // omp lists dozens of providers: those signed in are shown with their accounts, any is one choice away.
  const signedIn = providers.filter((provider) => provider.authenticated);
  const choices = providers.filter((provider) => provider.available);
  const chosen = choices.find((provider) => provider.id === choice) ?? null;
  return (
    <>
      <ul className="mt-1" data-tour="provider-accounts">
        {signedIn.map((provider) => (
          <ProviderAccountsRow
            key={provider.id}
            provider={provider}
            controller={controller}
            program={program}
            changes={changes}
            endsAt={
              program === undefined
                ? ends.find((each) => each.provider === provider.id)?.endsAt
                : undefined
            }
            onAdd={busy === null ? () => login(provider) : null}
            onChanged={changed}
          />
        ))}
      </ul>
      {signedIn.length === 0 && <p className="mt-2 text-sm text-t3">No provider is signed in.</p>}
      {choices.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2" data-tour="provider-sign-in">
          <Select
            items={choices.map((provider) => ({ value: provider.id, label: provider.name }))}
            value={choice}
            disabled={busy !== null}
            onValueChange={(next) => {
              if (typeof next === "string") setChoice(next);
            }}
          >
            <SelectTrigger
              aria-label="Provider to sign in to"
              size="sm"
              className="min-w-56 justify-between dark:bg-transparent"
            >
              <SelectValue placeholder="Sign in to a provider" />
            </SelectTrigger>
            {/* As wide as its longest name, up to the room there is; a name longer than that wraps (#2765). */}
            <SelectContent className="w-max min-w-(--anchor-width) max-w-(--available-width)">
              {choices.map((provider) => (
                <SelectItem key={provider.id} value={provider.id}>
                  <span className="whitespace-normal">
                    {provider.name}
                    {provider.authenticated && <span className="text-t3"> · signed in</span>}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="sm"
            variant="outline"
            disabled={chosen === null || busy !== null}
            onClick={() => {
              if (chosen !== null) login(chosen);
            }}
          >
            {busy === null ? "Sign in" : "Waiting…"}
          </Button>
        </div>
      )}
      {busy !== null && (
        <SignInProgress controller={controller} name={busy.name} own={program !== undefined} />
      )}
      {ended !== null && busy === null && (
        <p role="status" className="mt-2 text-sm text-t2">
          {ended}
        </p>
      )}
      {problem !== null && (
        <p role="alert" className="mt-2 text-xs text-bad-ink">
          {problem}
        </p>
      )}
    </>
  );
}

/**
 * A signed-in provider and the accounts omp stores for it, as omp's `/logout` lists them: each can be signed out,
 * another one added. A provider signed in some other way (an environment variable, models.yml) says where.
 */
function ProviderAccountsRow({
  provider,
  controller,
  program,
  changes,
  endsAt,
  onAdd,
  onChanged,
}: {
  readonly provider: LoginProvider;
  readonly controller: SignsIn;
  readonly program: SignInProgram | undefined;
  /** Bumped after every sign-in and sign-out: the accounts are read again. */
  readonly changes: number;
  /** When its sign-in ends, when the provider says so: signed in again before then, no chat stops. */
  readonly endsAt: number | undefined;
  /** Signs in to another account of this provider, or to the same one again; null while a sign-in runs. */
  readonly onAdd: (() => void) | null;
  /** A sign-out happened: the provider list is read again. */
  readonly onChanged: () => void;
}): ReactNode {
  const [accounts, setAccounts] = useState(() => lastAccounts(program, provider.id).get() ?? null);
  const [problem, setProblem] = useState<string | null>(null);
  /** The account the sign-out question is about, while it is open. */
  const [leaving, setLeaving] = useState<ProviderAccount | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    // `changes` is the reason to read again: after a sign-in or a sign-out.
    void changes;
    let current = true;
    controller.providerAccounts(provider.id).then(
      (read) => {
        lastAccounts(program, provider.id).set(read);
        if (!current) return;
        setAccounts(read);
        setProblem(null);
      },
      (failure: unknown) => {
        if (current) setProblem(`Could not load the accounts. ${asSentence(words(failure))}`);
      },
    );
    return () => {
      current = false;
    };
  }, [controller, program, provider.id, changes]);

  const signOut = (account: ProviderAccount): void => {
    setSigningOut(true);
    setProblem(null);
    controller
      .logoutAccount(provider.id, account.credentialId)
      .then((after) => {
        lastAccounts(program, provider.id).set(after);
        setAccounts(after);
        if (!after.removed) setProblem(`${account.label} was already signed out.`);
        onChanged();
      })
      .catch((failure: unknown) =>
        setProblem(`Could not sign out ${account.label}. ${asSentence(words(failure))}`),
      )
      .finally(() => setSigningOut(false));
  };

  const soon = endsAt !== undefined && signInWarning(endsAt, Date.now()) !== null;
  return (
    <li className="border-b border-l1 py-2.5" aria-label={provider.name}>
      <div className="flex items-center justify-between gap-4 text-sm">
        <span className="min-w-0 font-medium text-pretty text-t1">{provider.name}</span>
        <Button
          size="sm"
          variant="ghost"
          disabled={onAdd === null}
          onClick={() => onAdd?.()}
          data-tour="provider-add-account"
        >
          {soon || program?.severalAccounts === false ? "Sign in again" : "Add account"}
        </Button>
      </div>
      {endsAt !== undefined && (
        <p className={`mt-0.5 text-xs text-pretty ${soon ? "text-warn-ink" : "text-t3"}`}>
          {`Signed in until ${moment(endsAt)}.`}
          {soon && " Chats that use it then stop."}
        </p>
      )}
      {accounts === null && problem === null && (
        <p className="mt-1 text-xs text-t3">Loading the accounts…</p>
      )}
      {accounts !== null && (
        <ul className="mt-1 flex flex-col">
          {accounts.accounts.map((account) => (
            <li key={account.credentialId} className="flex items-center gap-3 py-1 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-t1">{account.label}</span>
                <span className="block truncate text-xs text-t3">{account.detail}</span>
              </span>
              {/* The chat another program's sign-in runs in is nobody's. */}
              {account.active && program === undefined && (
                <span className="shrink-0 text-xs text-ok-ink">Used by this chat</span>
              )}
              <Button
                size="sm"
                variant="ghost"
                disabled={signingOut}
                aria-label={`Sign out ${account.label}`}
                onClick={() => setLeaving(account)}
              >
                Sign out
              </Button>
            </li>
          ))}
          {accounts.accounts.length === 0 && (
            <li className="py-1 text-xs text-pretty text-t2">
              {accounts.otherSource === undefined
                ? "Signed in."
                : sourceWords(accounts.otherSource)}
            </li>
          )}
          {accounts.accounts.length > 0 && accounts.otherSource !== undefined && (
            <li className="py-1 text-xs text-pretty text-t3">
              {sourceWords(accounts.otherSource)}
            </li>
          )}
        </ul>
      )}
      {problem !== null && (
        <p role="alert" className="mt-1 text-xs text-bad-ink">
          {problem}
        </p>
      )}
      <AlertDialog
        open={leaving !== null}
        onOpenChange={(open) => {
          if (!open) setLeaving(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sign out {leaving?.label ?? ""}?</AlertDialogTitle>
            <AlertDialogDescription>
              Chats stop using this {provider.name} account. You can sign in to it again here.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (leaving === null) return;
                setLeaving(null);
                signOut(leaving);
              }}
            >
              Sign out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}
