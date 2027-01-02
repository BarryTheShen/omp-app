/**
 * Usage, as the omp app's panel shows it: your accounts' limits (each provider's windows; the dashboard shows them too,
 * with a button over its chats), then this chat: how full its context is and what it cost, where it pauses, and its
 * tokens and messages folded.
 */

import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  type StatsChat,
  type UsageLimitProvider,
  type UsageLimitWindow,
} from "@omp-app/contracts";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { RUNS_ON, useProgramOf } from "../../ui/src/chat/newChatsOn";
import { useLacks } from "../../ui/src/chat/useLacks";
import { atMoment } from "../../ui/src/clock";
import { oldReadingAt, useLimits } from "../../ui/src/dashboard/limits";
import { ownLastSeenOf } from "../../ui/src/lastSeen";
import {
  barPercent,
  combinedShare,
  limitTone,
  resetsInWords,
  spendWords,
  wholeNote,
} from "../../ui/src/panels/usage/usage-words";
import { PAUSE_AT, usePauseAt } from "../../ui/src/panels/usage/usePauseAt";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { useStatusSection } from "../../ui/src/status/useStatus";
import type { NativeChat } from "./chat";
import { Icon } from "./chrome";
import { useChatPart, useInSight } from "./inView";
import { Segments } from "./settings/app/kit";
import { statusKeep } from "./statusKeep";
import { colors } from "./theme";
import { keepUsage, keptUsage } from "./usageCache";

/** How often the chat's numbers are read again while its turn runs. */
const DURING_TURN_EVERY_MS = 10_000;
/** How often its whole history is read again while its turn runs (each read has omp's statistics read the chats). */
const WHOLE_DURING_TURN_EVERY_MS = 60_000;
/** The whole chat is read once more this long after the read at a turn's end (omp's statistics may be a turn behind). */
const WHOLE_AFTER_TURN_AGAIN_MS = 20_000;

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
  const pause = lacks.has("limits") ? null : (
    <Section title="Pause this chat at">
      <PauseAtSection chat={chat} />
    </Section>
  );
  return (
    <>
      <Section title={runsOn === undefined ? "Limits" : `Limits in ${runsOn}`}>
        <AccountsSection key={harness ?? ""} client={chat.client} harness={harness} />
      </Section>
      {lacks.has("statistics") ? (
        <>
          {program === null ? null : (
            <Section title="This chat">
              <RunsOn program={program} />
            </Section>
          )}
          {pause}
        </>
      ) : (
        <ChatUsageSections chat={chat} program={program}>
          {pause}
        </ChatUsageSections>
      )}
    </>
  );
}

/** The program the chat runs on, where the server has more than one. */
const RunsOn = ({ program }: { program: string }) => (
  <View style={styles.figure}>
    <Text style={styles.text}>{RUNS_ON}</Text>
    <Text style={[styles.text, styles.program]} numberOfLines={1}>
      {program}
    </Text>
  </View>
);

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
function ChatUsageSections({
  chat,
  program,
  children,
}: {
  chat: NativeChat;
  /** As `useProgramOf`. */
  program: string | null;
  /** What stands between the chat's context and cost and its folded numbers. */
  children: ReactNode;
}) {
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
            alive && setProblem(`Could not load this chat's usage. ${asSentence(say(failure))}`),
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
  const [open, setOpen] = useState(false);
  const runs = program === null ? null : <RunsOn program={program} />;
  if (usage === null)
    return (
      <>
        <Section title="This chat">
          {runs}
          <Text style={styles.muted}>{problem ?? "Loading…"}</Text>
        </Section>
        {children}
      </>
    );
  const { stats, tokensPerSecond } = usage;
  const context = stats.contextUsage;
  const premium = Math.round((stats.premiumRequests + Number.EPSILON) * 100) / 100;
  // The entire chat's, its subagents' included, once omp's statistics hold it.
  const cost =
    whole !== undefined && "chat" in whole && whole.chat !== null ? whole.chat.cost : stats.cost;
  return (
    <>
      <Section title="This chat">
        {runs}
        {context === undefined ? null : (
          <View
            accessible
            style={styles.gauge}
            accessibilityLabel={`Context used: ${context.percent.toFixed(1)}%, ${short.format(context.tokens)} of ${short.format(context.contextWindow)} tokens`}
          >
            <View style={styles.figure}>
              <Text style={styles.text}>Context</Text>
              <Text style={styles.text}>{context.percent.toFixed(1)}%</Text>
            </View>
            <Bar percent={context.percent} tone="normal" />
            <Text style={styles.note}>
              {short.format(context.tokens)} of {short.format(context.contextWindow)} tokens
            </Text>
          </View>
        )}
        <View style={styles.figure}>
          <Text style={styles.text}>Cost</Text>
          <Text style={styles.text}>{spendWords(cost)}</Text>
        </View>
        {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      </Section>
      {children}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.fold, pressed && styles.pressed]}
      >
        <Text style={styles.text}>Tokens and messages</Text>
        <Icon name={open ? "chevron.down" : "chevron.right"} size={12} color={colors.muted} />
      </Pressable>
      {open ? (
        <View style={styles.folded}>
          {stats.sessionFile === undefined || stats.sessionFile === "" ? null : (
            <WholeChatNumbers whole={whole} helped={chat.can("subagents")} />
          )}
          <Numbers
            title="Current context"
            rows={[
              stats.cost > 0 && ["Spent", spendWords(stats.cost)],
              premium > 0 && ["Premium requests", premium.toLocaleString()],
              ["Your messages", count(stats.userMessages)],
              ["Replies", count(stats.assistantMessages)],
              ["Tool calls", count(stats.toolCalls)],
            ]}
            note="Excludes messages that a summary replaced."
          />
          <Numbers
            title="Tokens in the current context"
            rows={[
              ["New input", short.format(stats.tokens.input)],
              stats.tokens.cacheRead > 0 && ["Cache read", short.format(stats.tokens.cacheRead)],
              stats.tokens.cacheWrite > 0 && [
                "Cache written",
                short.format(stats.tokens.cacheWrite),
              ],
              ["Output", short.format(stats.tokens.output)],
            ]}
          />
          {tokensPerSecond === null ? null : (
            <Numbers
              title="Last reply"
              rows={[["Speed", `${tokensPerSecond.toFixed(1)} tokens a second`]]}
            />
          )}
        </View>
      ) : null}
    </>
  );
}

type WholeChat = { readonly chat: StatsChat | null } | { readonly problem: string };

/** A chat's whole history (by its file) as the tab showed it last. */
const keptWhole = ownLastSeenOf<WholeChat>("usage-whole", 24);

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
          (found) => {
            if (!alive) return;
            keptWhole(file).set({ chat: found });
            setRead({ file, whole: { chat: found } });
          },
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
  if (read !== null && read.file === file && !("problem" in read.whole)) return read.whole;
  // Until it is read, and when it cannot be, what this phone showed last.
  const kept = file === undefined ? undefined : keptWhole(file).get();
  return kept ?? (read !== null && read.file === file ? read.whole : undefined);
}

function WholeChatNumbers({ whole, helped }: { whole: WholeChat | undefined; helped: boolean }) {
  const title = "Entire chat";
  if (whole === undefined) return <Numbers title={title} rows={[]} note="Calculating…" />;
  if ("problem" in whole) return <Numbers title={title} rows={[]} note={whole.problem} />;
  const { chat } = whole;
  if (chat === null)
    return <Numbers title={title} rows={[]} note="No statistics for this chat yet." />;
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

/** "Pause this chat at": off, a percent of its provider's 5-hour window, or a percent of its own share of it. */
function PauseAtSection({ chat }: { chat: NativeChat }) {
  const { at, ready, shown, type, choose, commit, used, note, held, problem } = usePauseAt(
    chat.client,
    chat,
  );
  const editable = ready && at !== "off";
  return (
    <>
      <Segments
        label="Pause this chat at"
        choices={PAUSE_AT}
        chosen={at}
        disabled={!ready}
        onPick={choose}
      />
      <View style={styles.figure}>
        <Text style={[styles.text, styles.grow]}>Percent of the 5-hour window</Text>
        <TextInput
          style={[styles.percent, !editable && styles.old]}
          value={shown}
          editable={editable}
          keyboardType="number-pad"
          returnKeyType="done"
          accessibilityLabel="Percent of the 5-hour window"
          onChangeText={type}
          onBlur={commit}
          onSubmitEditing={commit}
        />
      </View>
      {held === null ? null : <Text style={styles.warn}>{held}</Text>}
      {note === null ? null : <Text style={styles.note}>{note}</Text>}
      {used === null ? null : <Text style={styles.note}>{used}</Text>}
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
    </>
  );
}

/** Your accounts' usage windows, followed as omp reads them again. */
export function AccountsSection({
  client,
  harness,
  only,
  foot,
}: {
  client: AppClient;
  /** The program whose accounts they are; omp's when left out. */
  harness?: string | undefined;
  /** The providers to show; all when left out. */
  only?: readonly string[];
  /** What stands under each provider's bars: on the dashboard, the button over its running chats. */
  foot?: (providerId: string) => ReactNode;
}) {
  const { result, problem, now } = useLimits(client, "usage", harness);
  if (result === null) return <Text style={styles.muted}>{problem ?? "Loading…"}</Text>;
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
          foot={foot?.(provider.providerId)}
          provider={provider}
          now={now}
          old={oldReadingAt(result, now)}
        />
      ))}
      {Number.isNaN(fetched.getTime()) ? null : (
        <Text style={styles.note}>Updated {atMoment(fetched)}</Text>
      )}
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
    </>
  );
}

function ProviderLimits({
  foot,
  provider,
  now,
  old,
}: {
  foot: ReactNode;
  provider: UsageLimitProvider;
  now: Date;
  old: Date | null;
}) {
  const [open, setOpen] = useState(false);
  const accounts = provider.accounts ?? [];
  return (
    <View style={styles.provider}>
      <View style={styles.figure}>
        <Text style={[styles.providerName, styles.grow]} numberOfLines={1}>
          {provider.providerId}
        </Text>
        {accounts.length > 1 ? (
          <Pressable accessibilityRole="button" onPress={() => setOpen(!open)} hitSlop={8}>
            <Text style={styles.link}>{open ? "Hide accounts" : "By account"}</Text>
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
      {foot}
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
  const percentText = old === null ? used : `${used} ${atMoment(old)}`;
  const reset = resetsInWords(window.resetsAt, now);
  const below =
    combined !== null
      ? `${combined.left} · ${reset} for the most used account`
      : window.accounts > 1
        ? `${reset} (the most used of ${window.accounts} accounts)`
        : reset;
  return (
    <View
      accessible
      style={styles.limit}
      accessibilityLabel={`${name}, ${window.label.toLowerCase()} limit, ${percentText}, ${below}`}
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
  percent: {
    width: 72,
    minHeight: 44,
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
  fold: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 48,
    paddingHorizontal: 16,
  },
  folded: { gap: 10, paddingHorizontal: 16, paddingBottom: 14 },
  pressed: { opacity: 0.6 },
});
