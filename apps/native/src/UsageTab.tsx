/**
 * The chat's usage, as the omp app's Usage tab shows it: this chat's numbers (how full its context is, the whole chat
 * from omp's statistics, what is in its context now, its tokens, the last reply's speed), its usage pause and its own
 * budget, and your accounts' limits (each provider's windows, with Pause chats and Continue chats; the dashboard shows
 * them too).
 */

import type { AppClient } from "@omp-app/client";
import {
  ChatSessionPort,
  type StatsChat,
  USAGE_PAUSE_DEFAULT_PERCENT,
  type UsageLimitProvider,
  type UsageLimitWindow,
  type UsageSharesResult,
} from "@omp-app/contracts";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { RUNS_ON, useProgramOf } from "../../ui/src/chat/newChatsOn";
import { budgetHold, holdLimitWords, holdResumeWords } from "../../ui/src/chat/usagePause";
import { useLacks } from "../../ui/src/chat/useLacks";
import { oldReadingAt, useLimits } from "../../ui/src/dashboard/limits";
import { percentOf } from "../../ui/src/dashboard/usageControl";
import {
  barPercent,
  combinedShare,
  limitTone,
  partWords,
  resetsInWords,
  spendWords,
  wholeNote,
} from "../../ui/src/panels/usage/usage-words";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { useStatusSection } from "../../ui/src/status/useStatus";
import { AppSwitch } from "./AppSwitch";
import type { NativeChat } from "./chat";
import { useChatPart, useInSight } from "./inView";
import { statusKeep } from "./statusKeep";
import { colors } from "./theme";
import { keepUsage, keptUsage } from "./usageCache";

/** How often the chat's numbers are read again while its turn runs. */
const DURING_TURN_EVERY_MS = 10_000;
/** How often its whole history is read again while its turn runs (each read has omp's statistics read the chats). */
const WHOLE_DURING_TURN_EVERY_MS = 60_000;
/** The whole chat is read once more this long after the read at a turn's end (omp's statistics may be a turn behind). */
const WHOLE_AFTER_TURN_AGAIN_MS = 20_000;
/** A chat's own budget, as the web app offers it first (`UsagePanel.tsx`). */
const BUDGET_DEFAULT_PERCENT = 40;

const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);
const count = (value: number): string => value.toLocaleString();
/** A big number in brief: 545.6K, 14.6M. */
const short = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

type ChatUsage = Awaited<ReturnType<NativeChat["usage"]>>;

export function UsageTab({ chat }: { chat: NativeChat }) {
  const lacks = useLacks(chat);
  // Another program's chat spends the accounts that is signed in to; one that reads none leaves omp's.
  const harness = lacks.has("limits") ? undefined : chat.harness;
  const runsOn = chat.client.harnesses.find(({ id }) => id === harness)?.name;
  const program = useProgramOf(chat.client, chat);
  return (
    <>
      {program === null && lacks.has("statistics") ? null : (
        <Section title="This chat">
          {program === null ? null : (
            <View style={styles.figure}>
              <Text style={styles.figureName}>{RUNS_ON}</Text>
              <Text style={[styles.figureValue, styles.program]} numberOfLines={1}>
                {program}
              </Text>
            </View>
          )}
          {lacks.has("statistics") ? null : <ChatUsageSection chat={chat} />}
        </Section>
      )}
      {lacks.has("limits") ? null : (
        <>
          <Section title="Pause at the limit">
            <UsagePauseSection chat={chat} />
          </Section>
          <Section title="Its own budget">
            <UsageBudgetSection chat={chat} />
          </Section>
        </>
      )}
      <Section title={runsOn === undefined ? "Your accounts" : `Your accounts in ${runsOn}`}>
        <AccountsSection key={harness ?? ""} client={chat.client} harness={harness} />
      </Section>
    </>
  );
}

/** What the header over a page says already: a section of that name does not say it again. */
export const PageTitleContext = createContext<string | null>(null);

export function Section({ title, children }: { title: string; children: ReactNode }) {
  const said = useContext(PageTitleContext) === title;
  return (
    <View style={styles.section}>
      {said ? null : <Text style={styles.sectionTitle}>{title}</Text>}
      {children}
    </View>
  );
}

/** A list of figures under a heading, as the web app's `Numbers`; rows that are `false` are left out. */
function Numbers({
  title,
  rows,
  note,
}: {
  title: string;
  rows: readonly (readonly [string, string] | false)[];
  note?: string;
}) {
  return (
    <View style={styles.numbers}>
      <Text style={styles.numbersTitle}>{title}</Text>
      {rows.map((row) =>
        row === false ? null : (
          <View key={row[0]} style={styles.figure}>
            <Text style={styles.figureName}>{row[0]}</Text>
            <Text style={styles.figureValue}>{row[1]}</Text>
          </View>
        ),
      )}
      {note === undefined ? null : <Text style={styles.note}>{note}</Text>}
    </View>
  );
}

export function Bar({ percent, tone }: { percent: number; tone: "normal" | "warning" | "danger" }) {
  const color =
    tone === "danger" ? colors.danger : tone === "warning" ? colors.warning : colors.accent;
  return (
    <View style={styles.track}>
      <View style={[styles.fill, { width: `${barPercent(percent)}%`, backgroundColor: color }]} />
    </View>
  );
}

/**
 * The chat's numbers: from the server's status hub, sent when they change; from a server without one, read when shown,
 * every 10 s while a turn runs, and when the turn ends or the model changes.
 */
function ChatUsageSection({ chat }: { chat: NativeChat }) {
  // Out of view nothing is read; the numbers are read again as it is shown.
  const inView = useInSight();
  const live = useChatPart(chat.store, ({ phase }) => phase === "live") && inView;
  const working = useChatPart(chat.store, ({ working }) => working);
  const model = useChatPart(chat.store, ({ model }) =>
    model === null ? "" : `${model.provider}/${model.id}`,
  );
  // The numbers kept from the last read show at once; omp's answer replaces them.
  const [usage, setUsage] = useState<ChatUsage | null>(() =>
    chat.threadId === null ? null : keptUsage<ChatUsage>(chat.threadId),
  );
  const [problem, setProblem] = useState<string | null>(null);
  const hub = useStatusSection<ChatUsage | null>(
    chat.client,
    chat.threadId === null ? null : `chat:${chat.threadId}`,
    "stats",
    statusKeep,
  );
  const fromHub = hub.hub && chat.threadId !== null;
  useEffect(() => {
    if (!fromHub || hub.value === undefined || hub.value === null) return;
    setUsage(hub.value);
    setProblem(null);
    if (chat.threadId !== null) keepUsage(chat.threadId, hub.value);
  }, [chat, fromHub, hub.value]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed model is read again too
  useEffect(() => {
    if (!live || fromHub) return;
    let alive = true;
    let reading = false;
    const read = () => {
      if (reading) return;
      reading = true;
      chat
        .usage()
        .then(
          (found) => {
            if (!alive) return;
            setUsage(found);
            setProblem(null);
            if (chat.threadId !== null) keepUsage(chat.threadId, found);
          },
          (failure: unknown) =>
            alive && setProblem(`Could not read this chat's usage: ${say(failure)}`),
        )
        .finally(() => {
          reading = false;
        });
    };
    read();
    const timer = working ? setInterval(read, DURING_TURN_EVERY_MS) : undefined;
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [chat, live, working, model, fromHub]);
  // The chat knows its file before its numbers are here: its whole history is asked for beside them, not after.
  const whole = useWholeChat(
    chat,
    usage?.stats.sessionFile ?? chat.sessionFile ?? undefined,
    working,
  );
  useWaitProbe(chat.client, "usage: this chat", usage === null, "usage");
  if (usage === null) return <Text style={styles.muted}>{problem ?? "Reading…"}</Text>;
  const { stats, tokensPerSecond } = usage;
  const context = stats.contextUsage;
  const premium = Math.round((stats.premiumRequests + Number.EPSILON) * 100) / 100;
  return (
    <>
      {context === undefined ? null : (
        <View
          accessible
          style={styles.gauge}
          accessibilityLabel={`Context used: ${context.percent.toFixed(1)}%`}
        >
          <View style={styles.figure}>
            <Text style={styles.text}>Context</Text>
            <Text style={styles.text}>{context.percent.toFixed(1)}%</Text>
          </View>
          <Bar percent={context.percent} tone="normal" />
          <Text style={styles.note}>
            {short.format(context.tokens)} of {short.format(context.contextWindow)} tokens in the
            model's window
          </Text>
        </View>
      )}
      {stats.sessionFile === undefined || stats.sessionFile === "" ? null : (
        <WholeChatNumbers whole={whole} helped={chat.can("subagents")} />
      )}
      <Numbers
        title="In its context now"
        rows={[
          stats.cost > 0 && ["Spent", spendWords(stats.cost)],
          premium > 0 && ["Premium requests", premium.toLocaleString()],
          ["Your messages", count(stats.userMessages)],
          ["Replies", count(stats.assistantMessages)],
          ["Tool calls", count(stats.toolCalls)],
        ]}
      />
      <Numbers
        title="Tokens in its context now"
        rows={[
          ["New input", short.format(stats.tokens.input)],
          stats.tokens.cacheRead > 0 && [
            "Read from the cache",
            short.format(stats.tokens.cacheRead),
          ],
          stats.tokens.cacheWrite > 0 && [
            "Written to the cache",
            short.format(stats.tokens.cacheWrite),
          ],
          ["Output", short.format(stats.tokens.output)],
        ]}
        {...(stats.tokens.cacheRead > 0
          ? {
              note: "Each reply sends the conversation to the model again; what it had before comes from the cache, which costs less than new input. So the cache's count grows with every reply.",
            }
          : {})}
      />
      {tokensPerSecond === null ? null : (
        <Numbers
          title="Last reply"
          rows={[["Speed", `${tokensPerSecond.toFixed(1)} tokens a second`]]}
        />
      )}
      <Text style={styles.note}>
        In its context now{chat.harness === undefined ? ", as /session says it" : ""}. When a chat
        is compacted, a summary takes the place of its older messages; the whole chat still counts
        them.
      </Text>
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
    </>
  );
}

type WholeChat = { readonly chat: StatsChat | null } | { readonly problem: string };

/** The chat's whole history from omp's statistics: read when shown, every minute while a turn runs, and after it ends. */
function useWholeChat(
  chat: NativeChat,
  file: string | undefined,
  working: boolean,
): WholeChat | undefined {
  const inView = useInSight();
  const [read, setRead] = useState<{ readonly file: string; readonly whole: WholeChat } | null>(
    null,
  );
  useEffect(() => {
    if (!inView || file === undefined || file === "") return;
    let alive = true;
    let reading = false;
    let again: ReturnType<typeof setTimeout> | undefined;
    const readWhole = (then?: () => void) => {
      if (reading) return;
      reading = true;
      chat
        .wholeChat(file)
        .then(
          (found) => alive && setRead({ file, whole: { chat: found } }),
          (failure: unknown) => alive && setRead({ file, whole: { problem: say(failure) } }),
        )
        .finally(() => {
          reading = false;
          if (alive) then?.();
        });
    };
    readWhole(
      working
        ? undefined
        : () => {
            again = setTimeout(() => readWhole(), WHOLE_AFTER_TURN_AGAIN_MS);
          },
    );
    const timer = working ? setInterval(() => readWhole(), WHOLE_DURING_TURN_EVERY_MS) : undefined;
    return () => {
      alive = false;
      clearInterval(timer);
      clearTimeout(again);
    };
  }, [chat, file, working, inView]);
  return read !== null && read.file === file ? read.whole : undefined;
}

function WholeChatNumbers({ whole, helped }: { whole: WholeChat | undefined; helped: boolean }) {
  const title = "The whole chat";
  if (whole === undefined) return <Numbers title={title} rows={[]} note="Counting…" />;
  if ("problem" in whole) return <Numbers title={title} rows={[]} note={whole.problem} />;
  const { chat } = whole;
  if (chat === null)
    return <Numbers title={title} rows={[]} note="The statistics hold nothing of this chat yet." />;
  return (
    <Numbers
      title={title}
      rows={[
        ["Spent", spendWords(chat.cost)],
        ["Replies", count(chat.requests)],
        ["Tool calls", count(chat.toolCalls)],
        chat.subagents > 0 && ["Subagents", count(chat.subagents)],
        ["Tokens", short.format(chat.tokens)],
      ]}
      note={wholeNote(chat.unpriced, helped)}
    />
  );
}

/** A switch and a percent, as the usage pause and the budget take them. */
function PercentSetting({
  label,
  fieldLabel,
  on,
  shown,
  disabled,
  onSwitch,
  onType,
  onCommit,
}: {
  label: string;
  fieldLabel: string;
  on: boolean;
  shown: string;
  disabled: boolean;
  /** Gives back what `AppSwitch` holds the press by: the answer to wait for, or false when it did not take. */
  onSwitch: (on: boolean) => unknown;
  onType: (text: string) => void;
  onCommit: () => void;
}) {
  return (
    <>
      <View style={styles.figure}>
        <Text style={[styles.text, styles.grow]}>{label}</Text>
        <AppSwitch
          value={on}
          disabled={disabled}
          onValueChange={onSwitch}
          accessibilityLabel={label}
        />
      </View>
      <View style={styles.percentRow}>
        <Text style={styles.muted}>At</Text>
        <TextInput
          style={styles.percent}
          value={shown}
          editable={!disabled}
          keyboardType="number-pad"
          returnKeyType="done"
          accessibilityLabel={fieldLabel}
          onChangeText={onType}
          onBlur={onCommit}
          onSubmitEditing={onCommit}
        />
        <Text style={[styles.muted, styles.grow]}>% of its provider's 5-hour window</Text>
      </View>
    </>
  );
}

function UsagePauseSection({ chat }: { chat: NativeChat }) {
  const usagePause = useChatPart(chat.store, ({ usagePause }) => usagePause);
  const saved = chat.threadId !== null;
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const marked = usagePause !== null && usagePause.percent !== null;
  const shown = draft ?? String(usagePause?.percent ?? USAGE_PAUSE_DEFAULT_PERCENT);
  const set = (percent: number | null) => {
    setBusy(true);
    setProblem(null);
    return chat
      .setUsagePause(percent)
      .then(
        () => setDraft(null),
        (failure: unknown) => setProblem(`Not set: ${say(failure)}`),
      )
      .finally(() => setBusy(false));
  };
  return (
    <>
      <PercentSetting
        label="Pause this chat at its usage limit"
        fieldLabel="Pause at this percent"
        on={marked}
        shown={shown}
        disabled={!saved || busy}
        onSwitch={(on) => {
          if (!on) return set(null);
          const percent = percentOf(shown);
          if (percent !== null) return set(percent);
          setProblem("Type a whole number from 1 to 100.");
          return false;
        }}
        onType={(text) => {
          setDraft(text);
          setProblem(null);
        }}
        onCommit={() => {
          if (draft === null) return;
          const percent = percentOf(draft);
          if (percent === null) setProblem("Type a whole number from 1 to 100.");
          else if (marked && percent !== usagePause.percent) set(percent);
          else if (marked) setDraft(null);
        }}
      />
      <Text style={styles.note}>
        There, its agents hold at their next step, as with /pause, and the chat goes on when the
        window resets.
      </Text>
      {usagePause?.hold != null && !budgetHold(usagePause.hold) ? (
        <Text style={styles.warn}>
          Paused {holdLimitWords(usagePause.percent, usagePause.hold)} ·{" "}
          {holdResumeWords(usagePause.percent, usagePause.hold)}
        </Text>
      ) : null}
      {saved ? null : (
        <Text style={styles.note}>Send a first message, then this chat can be marked.</Text>
      )}
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
    </>
  );
}

function UsageBudgetSection({ chat }: { chat: NativeChat }) {
  const saved = chat.threadId !== null;
  const provider = useChatPart(chat.store, ({ model }) => model?.provider ?? null);
  const hold = useChatPart(chat.store, ({ usagePause }) => usagePause?.hold ?? null);
  const [shares, setShares] = useState<UsageSharesResult | null>(null);
  const [budget, setBudget] = useState<number | null | undefined>(undefined);
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    const readParts = () =>
      chat.usageShares().then(
        (read) => alive && setShares(read),
        (failure: unknown) => alive && setProblem(say(failure)),
      );
    void readParts();
    chat.usageBudgets().then(
      (read) =>
        alive &&
        setBudget(read.budgets.find((each) => each.threadId === chat.threadId)?.percent ?? null),
      (failure: unknown) => alive && setProblem(say(failure)),
    );
    const stop = chat.followLimits(() => void readParts());
    return () => {
      alive = false;
      stop();
    };
  }, [chat]);
  const window =
    provider === null ? undefined : shares?.providers.find((each) => each.providerId === provider);
  const part = window?.chats.find((each) => each.threadId === chat.threadId);
  const set = budget !== undefined && budget !== null;
  const shown = draft ?? String(budget ?? BUDGET_DEFAULT_PERCENT);
  const save = (percent: number | null) => {
    setBusy(true);
    setProblem(null);
    return chat
      .setUsageBudget(percent)
      .then(
        () => {
          setBudget(percent);
          setDraft(null);
        },
        (failure: unknown) => setProblem(`Not set: ${say(failure)}`),
      )
      .finally(() => setBusy(false));
  };
  return (
    <>
      {saved && provider !== null && shares !== null ? (
        <Text style={styles.text}>
          {window === undefined
            ? `No reading of ${provider}'s 5-hour window yet: the part counts from the next one.`
            : part === undefined
              ? `No part of ${provider}'s 5-hour window counted for this chat yet.`
              : `This chat used about ${partWords(part.share)} of ${provider}'s 5-hour window (${spendWords(part.cost)}).`}
        </Text>
      ) : null}
      <PercentSetting
        label="Pause this chat after its own part"
        fieldLabel="Pause after this chat's own percent"
        on={set}
        shown={shown}
        disabled={!saved || busy || budget === undefined}
        onSwitch={(on) => {
          if (!on) return save(null);
          const percent = percentOf(shown);
          if (percent !== null) return save(percent);
          setProblem("Type a whole number from 1 to 100.");
          return false;
        }}
        onType={(text) => {
          setDraft(text);
          setProblem(null);
        }}
        onCommit={() => {
          if (draft === null) return;
          const percent = percentOf(draft);
          if (percent === null) setProblem("Type a whole number from 1 to 100.");
          else if (set && percent !== budget) save(percent);
          else if (set) setDraft(null);
        }}
      />
      <Text style={styles.note}>
        Its part is an estimate: the window's growth between the app's readings, split by what each
        chat spent. There its agents hold at their next step, as with /pause, and it goes on when
        the window resets.
      </Text>
      {hold !== null && budgetHold(hold) ? (
        <Text style={styles.warn}>
          Paused at its own {budget ?? ""}% · {holdResumeWords(null, hold)}
        </Text>
      ) : null}
      {saved ? null : (
        <Text style={styles.note}>Send a first message, then this chat can have a budget.</Text>
      )}
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
    </>
  );
}

const clockWords = (at: Date): string =>
  at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Your accounts' usage windows, followed as omp reads them again, with Pause chats and Continue chats per provider. */
export function AccountsSection({
  client,
  harness,
  only,
}: {
  client: AppClient;
  /** The program whose accounts they are; omp's when left out. */
  harness?: string | undefined;
  /** The providers to show; all when left out. */
  only?: readonly string[];
}) {
  const { result, problem, now } = useLimits(client, "usage", harness);
  if (result === null) return <Text style={styles.muted}>{problem ?? "Reading…"}</Text>;
  if (result.state === "unavailable") return <Text style={styles.muted}>{result.reason}</Text>;
  const fetched = new Date(result.fetchedAt);
  const providers = result.providers.filter(({ providerId }) => only?.includes(providerId) ?? true);
  return (
    <>
      {providers.length === 0 ? (
        <Text style={styles.muted}>Your accounts report no usage limits.</Text>
      ) : null}
      {providers.map((provider) => (
        <ProviderLimits
          key={provider.providerId}
          client={client}
          harness={harness}
          provider={provider}
          now={now}
          old={oldReadingAt(result, now)}
        />
      ))}
      {Number.isNaN(fetched.getTime()) ? null : (
        <Text style={styles.note}>Updated {clockWords(fetched)}</Text>
      )}
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
    </>
  );
}

function ProviderLimits({
  client,
  harness,
  provider,
  now,
  old,
}: {
  client: AppClient;
  harness: string | undefined;
  provider: UsageLimitProvider;
  now: Date;
  old: Date | null;
}) {
  const [open, setOpen] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const accounts = provider.accounts ?? [];
  const pause = (paused: boolean) => {
    setPausing(true);
    setSaid(null);
    client
      .port(ChatSessionPort)
      .pauseProvider({
        providerId: provider.providerId,
        paused,
        ...(harness === undefined ? {} : { harness }),
      })
      .then(
        ({ chats }) =>
          setSaid(
            chats === 0
              ? `No chat runs on ${provider.providerId} now.`
              : `${paused ? "Paused" : "Continued"} ${chats === 1 ? "1 chat" : `${chats} chats`}.`,
          ),
        (failure: unknown) => setSaid(`Not done: ${say(failure)}`),
      )
      .finally(() => setPausing(false));
  };
  return (
    <View style={styles.provider}>
      <View style={styles.figure}>
        <Text style={[styles.providerName, styles.grow]} numberOfLines={1}>
          {provider.providerId}
        </Text>
        {accounts.length > 1 ? (
          <Pressable accessibilityRole="button" onPress={() => setOpen(!open)} hitSlop={8}>
            <Text style={styles.link}>{open ? "Hide each account" : "Each account"}</Text>
          </Pressable>
        ) : null}
      </View>
      {provider.windows.map((window) => (
        <LimitBar
          key={window.label}
          name={provider.providerId}
          window={window}
          now={now}
          old={old}
        />
      ))}
      <View style={styles.buttons}>
        <Button label="Pause chats" disabled={pausing} onPress={() => pause(true)} />
        <Button label="Continue chats" disabled={pausing} onPress={() => pause(false)} />
      </View>
      {said === null ? null : <Text style={styles.note}>{said}</Text>}
      {open
        ? accounts.map((account) => (
            <View key={account.label} style={styles.account}>
              <Text style={styles.accountName}>{account.label}</Text>
              {account.windows.map((window) => (
                <LimitBar
                  key={window.label}
                  name={`${provider.providerId} ${account.label}`}
                  window={{ ...window, accounts: 1 }}
                  now={now}
                  old={old}
                />
              ))}
            </View>
          ))
        : null}
    </View>
  );
}

/** One usage window: the share used, and when it resets; a window two or more accounts report reads combined. */
function LimitBar({
  name,
  window,
  now,
  old,
}: {
  name: string;
  window: UsageLimitWindow;
  now: Date;
  /** When this was so, if it is from before the line was lost (`oldReadingAt`). */
  old: Date | null;
}) {
  const combined = combinedShare(window);
  const percent = combined?.percent ?? window.usedPercent;
  const known = Number.isFinite(percent);
  const used = !known ? "usage unknown" : (combined?.used ?? `${Math.round(percent)}% used`);
  const percentText = old === null ? used : `${used} at ${clockWords(old)}`;
  const reset = resetsInWords(window.resetsAt, now);
  const below =
    combined !== null
      ? `${combined.left} · ${reset} for the fullest`
      : window.accounts > 1
        ? `${reset} (the fullest of ${window.accounts} accounts)`
        : reset;
  return (
    <View
      accessible
      style={styles.limit}
      accessibilityLabel={`${name}, ${window.label.toLowerCase()} limit: ${percentText}, ${below}`}
    >
      <View style={styles.figure}>
        <Text style={styles.text}>{window.label}</Text>
        <Text style={old === null ? styles.text : styles.note}>{percentText}</Text>
      </View>
      <View style={old === null ? null : styles.old}>
        <Bar percent={percent} tone={limitTone(percent)} />
      </View>
      <Text style={styles.note}>{below}</Text>
    </View>
  );
}

function Button({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.button, (pressed || disabled) && styles.pressed]}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  sectionTitle: { color: colors.text, fontSize: 15, fontWeight: "600" },
  text: { color: colors.text, fontSize: 14 },
  muted: { color: colors.muted, fontSize: 14 },
  note: { color: colors.muted, fontSize: 12 },
  old: { opacity: 0.5 },
  warn: { color: colors.warning, fontSize: 13 },
  problem: { color: colors.danger, fontSize: 13 },
  grow: { flex: 1 },
  gauge: { gap: 6 },
  numbers: { gap: 4 },
  numbersTitle: { color: colors.muted, fontSize: 13, fontWeight: "600" },
  figure: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  figureName: { color: colors.muted, fontSize: 14 },
  figureValue: { color: colors.text, fontSize: 14, fontVariant: ["tabular-nums"] },
  program: { flexShrink: 1 },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.border, overflow: "hidden" },
  fill: { height: 6, borderRadius: 3 },
  percentRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  percent: {
    width: 64,
    textAlign: "right",
    color: colors.text,
    fontSize: 15,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: colors.surface,
  },
  provider: { gap: 8, paddingVertical: 4 },
  providerName: { color: colors.text, fontSize: 14, fontWeight: "600" },
  link: { color: colors.accent, fontSize: 13 },
  limit: { gap: 4 },
  account: { gap: 6, paddingLeft: 12, borderLeftWidth: 1, borderLeftColor: colors.border },
  accountName: { color: colors.muted, fontSize: 12, fontWeight: "600" },
  buttons: { flexDirection: "row", gap: 8 },
  button: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  pressed: { opacity: 0.6 },
  buttonText: { color: colors.text, fontSize: 14, fontWeight: "500" },
});
