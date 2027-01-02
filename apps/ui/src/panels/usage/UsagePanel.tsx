import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  type StatsChat,
  StatsPort,
  type UsageLimitProvider,
  type UsageLimitWindow,
} from "@omp-app/contracts";
import { ChevronRight } from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { ChatController, ChatUsage } from "../../chat/controller";
import { RUNS_ON, useProgramOf } from "../../chat/newChatsOn";
import { useLacks } from "../../chat/useLacks";
import { atMoment } from "../../clock";
import { oldReadingAt, useLimits } from "../../dashboard/limits";
import { ownLastSeenOf } from "../../lastSeen";
import { useWaitProbe } from "../../perf/waits";
import { useStatusSection } from "../../status/useStatus";
import {
  barPercent,
  combinedShare,
  type LimitTone,
  limitTone,
  resetAtWords,
  resetsInWords,
  spendWords,
  wholeNote,
} from "./usage-words";
import { PAUSE_AT, usePauseAt } from "./usePauseAt";

const failureText = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/** A chat's numbers as the panel showed them last: a panel opened during a turn shows them. */
const keptUsage = ownLastSeenOf<ChatUsage>("usage", 50);

/** A chat's whole history (by its file) as the panel showed it last. */
const keptWhole = ownLastSeenOf<WholeChat>("usage-whole", 50);

const FILL: Record<LimitTone, string> = {
  normal: "bg-accent-ink",
  warning: "bg-warn",
  danger: "bg-bad",
};

function Section({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <section aria-label={title} className="flex flex-col gap-3 px-4 py-3">
      <h3 className="text-xs font-medium text-t3">{title}</h3>
      {children}
    </section>
  );
}

/**
 * A labelled group of numbers: a heading, then label and value rows; a row's third part is its exact value, shown on
 * hover where the row rounds it; then a note, when there is one.
 */
function Numbers({
  title,
  rows,
  note,
}: {
  readonly title: string;
  readonly rows: readonly (readonly [string, string, string?] | false)[];
  readonly note?: string;
}): ReactNode {
  const shown = rows.filter((row): row is readonly [string, string, string?] => row !== false);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a named group of figures, not of form controls, so not a fieldset
    <div role="group" aria-label={title} className="flex flex-col gap-1">
      <h4 className="text-[0.8125rem] font-medium text-t1">{title}</h4>
      {shown.length > 0 && (
        <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-[0.8125rem]">
          {shown.map(([label, value, exact]) => (
            <div key={label} className="contents">
              <dt className="text-t3">{label}</dt>
              <dd className="text-right text-t1 tabular-nums" title={exact}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {note !== undefined && <p className="text-xs text-pretty text-t3">{note}</p>}
    </div>
  );
}

/** A bar of a share used: filled to its percent, in the tone its share calls for. */
function Bar({
  label,
  percent,
  tone,
  valueText,
}: {
  readonly label: string;
  readonly percent: number;
  readonly tone: LimitTone;
  readonly valueText: string;
}): ReactNode {
  const fill = barPercent(percent);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Number.isFinite(percent) ? Math.round(fill) : undefined}
      aria-valuetext={valueText}
      data-tone={tone}
      className="h-1.5 w-full overflow-hidden rounded-full bg-l2"
    >
      <div className={`h-full rounded-full ${FILL[tone]}`} style={{ width: `${fill}%` }} />
    </div>
  );
}

const count = (value: number): string => value.toLocaleString();

/** A big number in brief: 545.6K, 14.6M. */
const short = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** How often a chat's numbers are read again while its turn runs: omp's counts grow with each finished message. */
const DURING_TURN_EVERY_MS = 10_000;

/**
 * How often a chat's whole history is read again while its turn runs: each read has omp's statistics page read the
 * chats that changed, a few seconds of its work, and a long-running chat may never end its turn while you look.
 */
const WHOLE_DURING_TURN_EVERY_MS = 60_000;

/**
 * How long after the read at a turn's end the whole chat is read once more. The server waits up to 10 s for omp's
 * statistics to read the turn, and answers with the reading before it otherwise (a busy computer); without a second read
 * the numbers would stay a turn behind until the next turn (#31).
 */
const WHOLE_AFTER_TURN_AGAIN_MS = 20_000;

/** A chat's whole history in omp's statistics, or why it could not be read. */
type WholeChat = { readonly chat: StatsChat | null } | { readonly problem: string };

/**
 * The chat's whole history (#19), its subagents' included, from omp's statistics: omp's /session counts only the
 * messages in the chat's context, which a compaction shortens. Read when it shows, every minute while a turn runs, and
 * when a turn ends, then once more `WHOLE_AFTER_TURN_AGAIN_MS` after that read; omp's statistics page reads the chats
 * first, which can take a minute the first time.
 */
function useWholeChat(
  client: AppClient,
  file: string | undefined,
  working: boolean,
): WholeChat | undefined {
  const [read, setRead] = useState<{ readonly file: string; readonly whole: WholeChat } | null>(
    null,
  );
  const show = useCallback((from: string, whole: WholeChat): void => {
    // Why it could not be read says nothing about the next time.
    if (!("problem" in whole)) keptWhole(from).set(whole);
    setRead({ file: from, whole });
  }, []);
  useEffect(() => {
    if (file === undefined || file === "") return;
    let alive = true;
    let reading = false;
    let again: number | undefined;
    const readWhole = (then?: () => void) => {
      if (reading) return;
      reading = true;
      client
        .port(StatsPort)
        .chat({ file })
        .then(
          ({ chat }) => alive && show(file, { chat }),
          (failure: unknown) => alive && show(file, { problem: failureText(failure) }),
        )
        .finally(() => {
          reading = false;
          if (alive) then?.();
        });
    };
    // Not working: the turn ended (or the chat just showed): read, and once more a little later.
    readWhole(
      working
        ? undefined
        : () => {
            again = window.setTimeout(() => readWhole(), WHOLE_AFTER_TURN_AGAIN_MS);
          },
    );
    const timer = working
      ? window.setInterval(() => {
          if (document.visibilityState === "visible") readWhole();
        }, WHOLE_DURING_TURN_EVERY_MS)
      : undefined;
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.clearTimeout(again);
    };
  }, [client, file, working, show]);
  if (read !== null && read.file === file && !("problem" in read.whole)) return read.whole;
  // Until it is read, and when it cannot be, what this page showed last.
  const kept = file === undefined ? undefined : keptWhole(file).get();
  return kept ?? (read !== null && read.file === file ? read.whole : undefined);
}

/** The chat's whole history: what it spent, its replies, tool calls, subagents and tokens; `helped`: `wholeNote`. */
function WholeChatNumbers({
  whole,
  helped,
}: {
  readonly whole: WholeChat | undefined;
  readonly helped: boolean;
}): ReactNode {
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
        ["Spent", spendWords(chat.cost), `$${chat.cost.toFixed(4)}`],
        ["Replies", count(chat.requests)],
        ["Tool calls", count(chat.toolCalls)],
        chat.subagents > 0 && ["Subagents", count(chat.subagents)],
        ["Tokens", short.format(chat.tokens), count(chat.tokens)],
      ]}
      note={wholeNote(chat.unpriced, helped)}
    />
  );
}

/** The program the chat runs on, where the server has more than one. */
const RunsOn = ({ program }: { readonly program: string }): ReactNode => (
  <dl className="flex items-baseline justify-between gap-3 text-[0.8125rem] text-t1">
    <dt>{RUNS_ON}</dt>
    <dd className="min-w-0 truncate">{program}</dd>
  </dl>
);

/**
 * The focused chat's numbers: from the server's status hub, sent when they change; from a server without one, read
 * when it shows, every 10 s while a turn runs, when a turn ends and when its model changes. A busy chat would
 * otherwise show nothing until its turn ends. Its whole history comes from omp's statistics.
 */
function ChatUsageSections({
  chat,
  client,
  program,
  children,
}: {
  readonly chat: ChatController;
  readonly client: AppClient;
  /** As `useProgramOf`. */
  readonly program: string | null;
  /** What stands between the chat's context and cost and its folded numbers. */
  readonly children: ReactNode;
}): ReactNode {
  const working = useSyncExternalStore(
    chat.store.subscribe,
    () => chat.store.getSnapshot().working,
  );
  const live = useSyncExternalStore(
    chat.store.subscribe,
    () => chat.store.getSnapshot().phase === "live",
  );
  const model = useSyncExternalStore(chat.store.subscribe, () => {
    const current = chat.store.getSnapshot().model;
    return current === null ? "" : `${current.provider}/${current.id}`;
  });
  /** The last read, with the chat it was read for: the section stays when the focused chat changes. */
  const [read, setRead] = useState<{
    readonly chat: ChatController;
    readonly usage: ChatUsage;
  } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const hub = useStatusSection<ChatUsage | null>(
    client,
    chat.threadId === null ? null : `chat:${chat.threadId}`,
    "stats",
  );
  const fromHub = hub.hub && chat.threadId !== null;
  useEffect(() => {
    if (!fromHub || hub.value === undefined || hub.value === null) return;
    if (chat.threadId !== null) keptUsage(chat.threadId).set(hub.value);
    setRead({ chat, usage: hub.value });
    setProblem(null);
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
        .then((usage) => {
          if (chat.threadId !== null) keptUsage(chat.threadId).set(usage);
          if (!alive) return;
          setRead({ chat, usage });
          setProblem(null);
        })
        .catch(
          (failure: unknown) =>
            alive &&
            setProblem(`Could not load this chat's usage. ${asSentence(failureText(failure))}`),
        )
        .finally(() => {
          reading = false;
        });
    };
    read();
    const timer = working
      ? window.setInterval(() => {
          if (document.visibilityState === "visible") read();
        }, DURING_TURN_EVERY_MS)
      : undefined;
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [chat, live, working, model, fromHub]);

  // Until this chat's numbers are read, the ones this page showed last.
  const usage =
    read?.chat === chat
      ? read.usage
      : chat.threadId === null
        ? undefined
        : keptUsage(chat.threadId).get();
  // The chat knows its file before its numbers are here: its whole history is asked for beside them, not after.
  const file = usage?.stats.sessionFile ?? chat.sessionFile ?? undefined;
  const whole = useWholeChat(client, file, working);
  useWaitProbe(client, "usage: this chat", usage === undefined, "usage");
  const [open, setOpen] = useState(false);
  const numbers = useId();
  const runs = program !== null && <RunsOn program={program} />;
  if (usage === undefined)
    return (
      <>
        <Section title="This chat">
          {runs}
          <p className="text-[0.8125rem] text-t3">{problem ?? "Loading…"}</p>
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
        {context !== undefined && (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between text-[0.8125rem]">
              <span className="text-t1">Context</span>
              <span className="text-t1 tabular-nums">{context.percent.toFixed(1)}%</span>
            </div>
            <Bar
              label="Context used"
              percent={context.percent}
              tone="normal"
              valueText={`${count(context.tokens)} of ${count(context.contextWindow)} tokens`}
            />
            <p
              className="text-xs text-t3 tabular-nums"
              title={`${count(context.tokens)} of ${count(context.contextWindow)} tokens`}
            >
              {short.format(context.tokens)} of {short.format(context.contextWindow)} tokens
            </p>
          </div>
        )}
        <div
          className="flex items-baseline justify-between text-[0.8125rem] text-t1"
          title={`$${cost.toFixed(4)}`}
        >
          <span>Cost</span>
          <span className="tabular-nums">{spendWords(cost)}</span>
        </div>
        {problem !== null && <p className="text-xs text-bad-ink">{problem}</p>}
      </Section>
      {children}
      <div data-tour="usage-numbers" className="flex flex-col">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={numbers}
          className="flex h-10 items-center justify-between px-4 text-left text-[0.8125rem] text-t1 hover:bg-l1 max-sm:h-12 tablet:h-12"
          onClick={() => setOpen((shown) => !shown)}
        >
          Tokens and messages
          <ChevronRight
            aria-hidden
            className={`size-4 text-t3 transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
          />
        </button>
        {open && (
          <section
            id={numbers}
            aria-label="Tokens and messages"
            className="flex flex-col gap-3 px-4 pb-3"
          >
            {stats.sessionFile !== undefined && stats.sessionFile !== "" && (
              <WholeChatNumbers whole={whole} helped={chat.can("subagents")} />
            )}
            {/* The chat's own counts. Left out: tool results (one for each call) and the total, which counts its notes too. */}
            <Numbers
              title="Current context"
              rows={[
                stats.cost > 0 && ["Spent", spendWords(stats.cost), `$${stats.cost.toFixed(4)}`],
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
                ["New input", short.format(stats.tokens.input), count(stats.tokens.input)],
                stats.tokens.cacheRead > 0 && [
                  "Cache read",
                  short.format(stats.tokens.cacheRead),
                  count(stats.tokens.cacheRead),
                ],
                stats.tokens.cacheWrite > 0 && [
                  "Cache written",
                  short.format(stats.tokens.cacheWrite),
                  count(stats.tokens.cacheWrite),
                ],
                ["Output", short.format(stats.tokens.output), count(stats.tokens.output)],
              ]}
            />
            {tokensPerSecond !== null && (
              <Numbers
                title="Last reply"
                rows={[["Speed", `${tokensPerSecond.toFixed(1)} tokens a second`]]}
              />
            )}
          </section>
        )}
      </div>
    </>
  );
}

/**
 * One usage window: the share used, its words, and when it resets (the clock time on hover). A window two or more
 * accounts report reads as omp's combined line (#13); one account's, or an account's own, as its share.
 */
function LimitBar({
  name,
  window,
  now,
  old,
}: {
  /** Whose window it is, for the bar's name: the provider, or the provider and an account. */
  readonly name: string;
  readonly window: UsageLimitWindow;
  readonly now: Date;
  /** When this was so, if it is from before the line was lost (`oldReadingAt`). */
  readonly old: Date | null;
}): ReactNode {
  const combined = combinedShare(window);
  const percent = combined?.percent ?? window.usedPercent;
  const known = Number.isFinite(percent);
  const used = !known ? "usage unknown" : (combined?.used ?? `${Math.round(percent)}% used`);
  const percentText = old === null ? used : `${used} ${atMoment(old)}`;
  const reset = resetsInWords(window.resetsAt, now);
  // A server from before #13 sends the fullest account's share alone.
  const below =
    combined !== null
      ? `${combined.left} · ${reset} for the most used account`
      : window.accounts > 1
        ? `${reset} (the most used of ${window.accounts} accounts)`
        : reset;
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[0.8125rem] text-t1">{window.label}</span>
      <div className="flex items-center gap-2">
        <div className={`min-w-0 flex-1 ${old === null ? "" : "opacity-50"}`}>
          <Bar
            label={`${name}, ${window.label.toLowerCase()} limit`}
            percent={percent}
            tone={limitTone(percent)}
            valueText={`${percentText}, ${below}`}
          />
        </div>
        <span className={`shrink-0 text-xs tabular-nums ${old === null ? "text-t1" : "text-t3"}`}>
          {percentText}
        </span>
      </div>
      <p className="text-xs text-t3" title={resetAtWords(window.resetsAt, now)}>
        {below}
      </p>
    </div>
  );
}

/**
 * One provider's windows, its accounts combined as omp's short form counts them; with two or more accounts, Each
 * account opens each one's own windows, under the name `omp usage` gives it, its email whole (#13): addresses of one
 * person often differ only at their end.
 */
function ProviderLimits({
  provider,
  now,
  old,
  foot,
}: {
  readonly provider: UsageLimitProvider;
  readonly now: Date;
  readonly old: Date | null;
  /** What stands under its bars. */
  readonly foot?: ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const each = useId();
  const accounts = provider.accounts ?? [];
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <h4 className="min-w-0 flex-1 truncate text-[0.8125rem] font-medium text-t1">
          {provider.providerId}
        </h4>
        {accounts.length > 1 && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-expanded={open}
            aria-controls={each}
            onClick={() => setOpen((shown) => !shown)}
          >
            <ChevronRight
              aria-hidden
              className={`transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
            />
            By account
          </Button>
        )}
      </div>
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
      {open && (
        <div id={each} className="flex flex-col gap-3 border-l border-l2 pl-3">
          {accounts.map((account) => (
            <section
              key={account.label}
              aria-label={`${provider.providerId}, ${account.label}`}
              className="flex flex-col gap-2"
            >
              <h5 className="text-xs font-medium break-all text-t2">{account.label}</h5>
              {account.windows.map((window) => (
                <LimitBar
                  key={window.label}
                  name={`${provider.providerId} ${account.label}`}
                  window={{ ...window, accounts: 1 }}
                  now={now}
                  old={old}
                />
              ))}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The signed-in accounts' usage limits as omp reports them, or the program `harness` that another chat runs on, read when
 * the panel opens and every minute after; the dashboard shows them too (#2836).
 */
export function AccountsSection({
  client,
  harness,
  only,
  foot,
}: {
  readonly client: AppClient;
  readonly harness?: string | undefined;
  /** The providers to show; all when left out. */
  readonly only?: readonly string[];
  /** What stands under each provider's bars: on the dashboard, the button over its running chats. */
  readonly foot?: (providerId: string) => ReactNode;
}): ReactNode {
  const { result, problem, now } = useLimits(client, "usage", harness);
  if (result === null) return <p className="text-[0.8125rem] text-t3">{problem ?? "Loading…"}</p>;
  if (result.state === "unavailable")
    return <p className="text-[0.8125rem] text-t3">{result.reason}</p>;
  const fetched = new Date(result.fetchedAt);
  const providers = result.providers.filter(({ providerId }) => only?.includes(providerId) ?? true);
  return (
    <>
      {providers.length === 0 && (
        <p className="text-[0.8125rem] text-t3">Your accounts report no usage limits.</p>
      )}
      {providers.map((provider) => (
        <ProviderLimits
          key={provider.providerId}
          provider={provider}
          now={now}
          old={oldReadingAt(result, now)}
          foot={foot?.(provider.providerId)}
        />
      ))}
      {!Number.isNaN(fetched.getTime()) && (
        <p className="text-xs text-t3">Updated {atMoment(fetched)}</p>
      )}
      {problem !== null && <p className="text-xs text-bad-ink">{problem}</p>}
    </>
  );
}

/** "Pause this chat at": off, a percent of its provider's 5-hour window, or a percent of its own share of it. */
function PauseAtSection({
  client,
  chat,
}: {
  readonly client: AppClient;
  readonly chat: ChatController;
}): ReactNode {
  const fieldId = useId();
  const { at, ready, shown, wrong, type, choose, commit, used, note, held, problem } = usePauseAt(
    client,
    chat,
  );
  return (
    <div data-tour="usage-pause" className="flex flex-col gap-2">
      <ToggleGroup
        aria-label="Pause this chat at"
        spacing={0.5}
        disabled={!ready}
        className="w-full rounded-lg border border-l2 p-0.5"
        value={[at]}
        onValueChange={([next]) => {
          const picked = PAUSE_AT.find(({ value }) => value === next);
          if (picked !== undefined) choose(picked.value);
        }}
      >
        {PAUSE_AT.map(({ value, label }) => (
          <ToggleGroupItem
            key={value}
            value={value}
            className="h-8 flex-1 text-[0.8125rem] text-t2 hover:text-t1 aria-pressed:bg-l2 aria-pressed:text-t1 max-sm:h-11 tablet:h-11"
          >
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className="flex items-center justify-between gap-3 text-[0.8125rem] text-t1">
        <label htmlFor={fieldId}>Percent of the 5-hour window</label>
        <Input
          id={fieldId}
          value={shown}
          inputMode="numeric"
          disabled={!ready || at === "off"}
          aria-invalid={wrong}
          className="h-8 w-16 text-right max-sm:h-11 max-sm:w-20 tablet:h-11 dark:bg-transparent"
          onChange={(event) => type(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            commit();
          }}
        />
      </div>
      {held !== null && (
        <p role="status" className="text-xs text-warn-ink">
          {held}
        </p>
      )}
      {note !== null && <p className="text-xs text-pretty text-t3">{note}</p>}
      {used !== null && <p className="text-xs text-pretty text-t3">{used}</p>}
      {problem !== null && <p className="text-xs text-bad-ink">{problem}</p>}
    </div>
  );
}

/** Usage: your accounts' limits, then the focused chat: its context and cost, where it pauses, and its numbers folded. */
export function UsagePanel({
  client,
  chat,
}: {
  readonly client: AppClient;
  readonly chat: ChatController | null;
}): ReactNode {
  const lacks = useLacks(chat);
  const limits = chat !== null && !lacks.has("limits");
  // Another program's chat spends the accounts that is signed in to; one that reads none leaves omp's.
  const harness = limits ? chat.harness : undefined;
  const runsOn = client.harnesses.find(({ id }) => id === harness)?.name;
  const program = useProgramOf(client, chat);
  const pause = limits && (
    <Section title="Pause this chat at">
      <PauseAtSection key={chat.threadId ?? "new"} client={client} chat={chat} />
    </Section>
  );
  return (
    <div className="flex flex-col divide-y divide-l2">
      <Section title={runsOn === undefined ? "Limits" : `Limits in ${runsOn}`}>
        <AccountsSection key={harness ?? ""} client={client} harness={harness} />
      </Section>
      {chat === null ? (
        <Section title="This chat">
          <p className="text-[0.8125rem] text-t3">Open a chat to see its usage.</p>
        </Section>
      ) : lacks.has("statistics") ? (
        <>
          {program !== null && (
            <Section title="This chat">
              <RunsOn program={program} />
            </Section>
          )}
          {pause}
        </>
      ) : (
        <ChatUsageSections
          key={chat.threadId ?? "new"}
          chat={chat}
          client={client}
          program={program}
        >
          {pause}
        </ChatUsageSections>
      )}
    </div>
  );
}
