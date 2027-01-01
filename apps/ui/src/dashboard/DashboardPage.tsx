import type { AppClient } from "@omp-app/client";
import {
  ChatSessionPort,
  type RunningChat,
  type Share,
  SharesPort,
  type ThreadId,
  USAGE_BUDGET_HOLD_RULE,
  type UsageActivityResult,
  UsageLimitStore,
  type UsageQueueResult,
  type UsageRule,
  type UsageRuleScope,
  type UsageRulesResult,
} from "@omp-app/contracts";
import { ChevronLeft, ExternalLink, Pencil, Plus, Trash2 } from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { ChatTarget } from "../chat/controller";
import { begun, moment } from "../clock";
import { AccountsSection } from "../panels/usage/UsagePanel";
import { AnswerEveryChat } from "../panels/workbench/AnswerQuestions";
import { DashboardBriefing } from "../panels/workbench/DashboardBriefing";
import {
  DashboardWorkbench,
  type ThreadAsk,
  WORKBENCH_HEIGHT,
} from "../panels/workbench/DashboardWorkbench";
import { sortsQuestions } from "../panels/workbench/questionTypes";
import { useShareLink } from "../shares/link";
import { useRunningChats } from "../sidebar/useRunningChats";
import { UndoLine } from "../UndoLine";
import { ThreadLinkContext } from "../vendor/collab-web/components/transcript/Markdown";
import { ChatsSection, HoldChats } from "./ChatsSection";
import { useModels } from "./chatsUsage";
import { Overview } from "./Overview";
import { problemWords } from "./problems";
import { QuestionsInThreads } from "./QuestionsInThreads";
import { QuestionsSection } from "./QuestionsSection";
import { Section } from "./Section";
import { SpeedSection } from "./SpeedSection";
import { StatsSummaryView } from "./StatsSummary";
import { stayAt } from "./stayAt";
import { TasksSection } from "./TasksSection";
import { TodoSection } from "./TodoSection";
import { ChatParts, WindowsOverTheDay } from "./UsageCharts";
import {
  ACTIVITY_SHOWN,
  ACTIVITY_WORDS,
  ANY_PROVIDER,
  cacheWords,
  chatName,
  conditionWords,
  holdWords,
  LISTED_CHATS,
  NEW_RULE,
  paceWords,
  percentOf,
  REASON_WORDS,
  RULES_LATER,
  scopeWords,
  useHeldPresses,
  usePace,
  useUsageControl,
} from "./usageControl";
import { useStages } from "./useStages";

/**
 * A part as it was read last, with why it could not be read again under it: on a line that drops many times a day, one
 * failed read is no reason to take away what is known.
 */
function LastRead({
  problem,
  children,
}: {
  readonly problem: string | null;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="flex flex-col gap-2">
      {children}
      {problem !== null && <p className="text-xs text-t3">{problem}</p>}
    </div>
  );
}

/** Each window's pace from the server's readings of the last hour, read again with every usage read. */
export function PaceSection({ client }: { readonly client: AppClient }): ReactNode {
  const { pace, problem } = usePace(client);
  if (pace === null) return <p className="text-[0.8125rem] text-t3">{problem ?? "Loading…"}</p>;
  if (pace.windows.length === 0)
    return (
      <LastRead problem={problem}>
        <p className="text-[0.8125rem] text-t3">
          No usage data yet. The server stores it from the next usage check.
        </p>
      </LastRead>
    );
  const now = Date.now();
  return (
    <LastRead problem={problem}>
      <ul className="flex flex-col gap-1.5">
        {pace.windows.map((window) => (
          <li key={`${window.providerId}\u0000${window.label}`} className="text-[0.8125rem]">
            <span className="text-t1">
              {window.providerId}, {window.label}
            </span>
            <span className="text-t3"> · {paceWords(window, now)}</span>
          </li>
        ))}
      </ul>
    </LastRead>
  );
}

/** One condition of the editor: a switch, and its value. */
function Condition({
  label,
  on,
  onOn,
  children,
}: {
  readonly label: string;
  readonly on: boolean;
  readonly onOn: (on: boolean) => void;
  readonly children: ReactNode;
}): ReactNode {
  const id = useId();
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-2">
      <Switch id={id} checked={on} onCheckedChange={onOn} />
      <label htmlFor={id} className="text-[0.8125rem] text-t1">
        {label}
      </label>
      {on && children}
    </div>
  );
}

/** The editor of one rule: its name, its chats and its conditions. */
function RuleEditor({
  rule,
  scope,
  providers,
  running,
  onSave,
  onCancel,
}: {
  readonly rule: UsageRule;
  /** Who it pauses (#14): the chats picked, or every chat, on any provider or one. */
  readonly scope: UsageRuleScope;
  /** The providers the accounts report, to keep a rule to one (#14). */
  readonly providers: readonly string[];
  readonly running: readonly RunningChat[];
  readonly onSave: (rule: UsageRule, scope: UsageRuleScope) => Promise<void>;
  readonly onCancel: () => void;
}): ReactNode {
  const [name, setName] = useState(rule.name);
  const [chats, setChats] = useState<readonly ThreadId[]>(rule.chats);
  const [fiveHour, setFiveHour] = useState(rule.fiveHourAt === null ? "" : String(rule.fiveHourAt));
  const [fiveHourOn, setFiveHourOn] = useState(rule.fiveHourAt !== null);
  const [weekly, setWeekly] = useState(rule.weeklyAt === null ? "90" : String(rule.weeklyAt));
  const [weeklyOn, setWeeklyOn] = useState(rule.weeklyAt !== null);
  const [pace, setPace] = useState(rule.paceAt === null ? "95" : String(rule.paceAt));
  const [paceOn, setPaceOn] = useState(rule.paceAt !== null);
  const [from, setFrom] = useState(rule.hours?.from ?? "08:00");
  const [to, setTo] = useState(rule.hours?.to ?? "23:00");
  const [hoursOn, setHoursOn] = useState(rule.hours !== null);
  const [together, setTogether] = useState(rule.accounts === "together");
  const [everyChat, setEveryChat] = useState(scope.everyChat);
  const [provider, setProvider] = useState<string | null>(scope.provider);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const nameId = useId();
  const listed = [
    ...running.map((chat) => chat.threadId),
    ...chats.filter((id) => !running.some((chat) => chat.threadId === id)),
  ];
  const providerChoices = [
    { value: ANY_PROVIDER, label: "any provider" },
    ...[...new Set([...providers, ...(scope.provider === null ? [] : [scope.provider])])].map(
      (id) => ({ value: id, label: id }),
    ),
  ];

  const save = async (): Promise<void> => {
    const fiveHourAt = fiveHourOn ? percentOf(fiveHour) : null;
    const weeklyAt = weeklyOn ? percentOf(weekly) : null;
    const paceAt = paceOn ? percentOf(pace) : null;
    if (
      (fiveHourOn && fiveHourAt === null) ||
      (weeklyOn && weeklyAt === null) ||
      (paceOn && paceAt === null)
    ) {
      setProblem("Enter a whole number from 1 to 100.");
      return;
    }
    if (hoursOn && from === to) {
      setProblem("The start and end time must be different.");
      return;
    }
    if (!fiveHourOn && !weeklyOn && !paceOn && !hoursOn) {
      setProblem("Turn on at least one condition.");
      return;
    }
    if (name.trim() === "") {
      setProblem("Enter a name for the rule.");
      return;
    }
    setSaving(true);
    setProblem(null);
    try {
      await onSave(
        {
          ...rule,
          name: name.trim(),
          chats: [...chats],
          fiveHourAt,
          weeklyAt,
          paceAt,
          hours: hoursOn ? { from, to } : null,
          accounts: together ? "together" : "fullest",
        },
        { everyChat, provider },
      );
    } catch (failure) {
      setProblem(problemWords(failure, RULES_LATER, "save the rule"));
      setSaving(false);
    }
  };

  return (
    <form
      aria-label="Edit rule"
      className="flex flex-col gap-3 rounded-lg border border-l2 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="flex flex-col gap-1">
        <label htmlFor={nameId} className="text-xs text-t3">
          Name
        </label>
        <Input
          id={nameId}
          value={name}
          maxLength={120}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-xs text-t3">Pause when any condition applies</legend>
        <Condition label="the 5-hour window is at" on={fiveHourOn} onOn={setFiveHourOn}>
          <Input
            aria-label="5-hour window percent"
            inputMode="numeric"
            className="w-16"
            value={fiveHour}
            onChange={(event) => setFiveHour(event.target.value)}
          />
          <span className="text-[0.8125rem] text-t3">%</span>
        </Condition>
        <Condition label="the weekly window is at" on={weeklyOn} onOn={setWeeklyOn}>
          <Input
            aria-label="Weekly window percent"
            inputMode="numeric"
            className="w-16"
            value={weekly}
            onChange={(event) => setWeekly(event.target.value)}
          />
          <span className="text-[0.8125rem] text-t3">%</span>
        </Condition>
        <Condition label="the pace would exceed" on={paceOn} onOn={setPaceOn}>
          <Input
            aria-label="Pace percent"
            inputMode="numeric"
            className="w-16"
            value={pace}
            onChange={(event) => setPace(event.target.value)}
          />
          <span className="text-[0.8125rem] text-t3">% at the 5-hour window's reset</span>
        </Condition>
        <Condition label="the time is between" on={hoursOn} onOn={setHoursOn}>
          <Input
            aria-label="From"
            type="time"
            className="w-28"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
          <span className="text-[0.8125rem] text-t3">and</span>
          <Input
            aria-label="To"
            type="time"
            className="w-28"
            value={to}
            onChange={(event) => setTo(event.target.value)}
          />
        </Condition>
        <p className="text-xs text-t3">
          Chats pause at their next step and continue when no condition applies. A chat that you
          resume manually runs until a condition applies again.
        </p>
      </fieldset>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-xs text-t3">
          For a provider with two or more accounts, use
        </legend>
        <RadioGroup
          aria-label="For a provider with two or more accounts, use"
          className="gap-0"
          value={together ? "together" : "fullest"}
          onValueChange={(picked) => setTogether(picked === "together")}
        >
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the round mark inside is the control */}
          <label className="flex min-h-11 items-center gap-2 text-[0.8125rem] text-t1">
            <RadioGroupItem value="fullest" aria-label="The most used account" />
            The most used account
          </label>
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the round mark inside is the control */}
          <label className="flex min-h-11 items-center gap-2 text-[0.8125rem] text-t1">
            <RadioGroupItem value="together" aria-label="All accounts together" />
            All accounts together
          </label>
        </RadioGroup>
        <p className="text-xs text-t3">
          Together, the use of all accounts is added up. For example, 1.02 of 2 used is 51%. The
          pace always follows the most used account.
        </p>
      </fieldset>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-xs text-t3">Chats to pause</legend>
        <RadioGroup
          aria-label="Chats to pause"
          className="gap-0"
          value={everyChat ? "every" : "picked"}
          onValueChange={(picked) => setEveryChat(picked === "every")}
        >
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the round mark inside is the control */}
          <label className="flex min-h-11 items-center gap-2 text-[0.8125rem] text-t1">
            <RadioGroupItem value="picked" aria-label="Selected chats" />
            Selected chats
          </label>
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the round mark inside is the control */}
          <label className="flex min-h-11 items-center gap-2 text-[0.8125rem] text-t1">
            <RadioGroupItem value="every" aria-label="All chats, including new ones" />
            All chats, including new ones
          </label>
        </RadioGroup>
        <div className="flex min-h-11 flex-wrap items-center gap-2 text-[0.8125rem] text-t1">
          With a model of
          <Select
            items={providerChoices}
            value={provider ?? ANY_PROVIDER}
            onValueChange={(next) => {
              if (typeof next === "string") setProvider(next === ANY_PROVIDER ? null : next);
            }}
          >
            <SelectTrigger
              aria-label="Provider"
              size="sm"
              className="min-w-36 justify-between dark:bg-transparent"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {providerChoices.map((choice) => (
                <SelectItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {!everyChat && listed.length === 0 && (
          <p className="text-[0.8125rem] text-t3">No chats are running.</p>
        )}
        {!everyChat &&
          listed.map((id) => (
            <label key={id} className="flex min-h-11 items-center gap-2 text-[0.8125rem] text-t1">
              <input
                type="checkbox"
                className="size-4"
                checked={chats.includes(id)}
                onChange={(event) =>
                  setChats((now) =>
                    event.target.checked ? [...now, id] : now.filter((each) => each !== id),
                  )
                }
              />
              {chatName(id, running)}
            </label>
          ))}
      </fieldset>
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving}>
          Save rule
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** The usage rules: each with its conditions and chats, on or off, to edit or remove; and a new one. */
export function RulesSection({
  client,
  running,
  rules,
  problem,
  reload,
}: {
  readonly client: AppClient;
  readonly running: readonly RunningChat[];
  readonly rules: UsageRulesResult | null;
  readonly problem: string | null;
  readonly reload: () => void;
}): ReactNode {
  const [editing, setEditing] = useState<UsageRule | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [scopes, setScopes] = useState<ReadonlyMap<string, UsageRuleScope>>(new Map());
  const [providers, setProviders] = useState<readonly string[]>([]);
  const session = client.port(ChatSessionPort);
  // Read again with each read of the rules: a rule saved or removed may have changed its scope.
  useEffect(() => {
    if (rules === null) return;
    let alive = true;
    client
      .port(ChatSessionPort)
      .usageRuleScopes({})
      .then(
        (read) =>
          alive &&
          setScopes(
            new Map(
              read.scopes.map(({ id, everyChat, provider }) => [id, { everyChat, provider }]),
            ),
          ),
        () => undefined,
      );
    return () => {
      alive = false;
    };
  }, [client, rules]);
  useEffect(() => {
    let alive = true;
    client
      .port(UsageLimitStore)
      .read({})
      .then(
        (read) =>
          alive &&
          read.state === "ready" &&
          setProviders(read.providers.map((each) => each.providerId)),
        () => undefined,
      );
    return () => {
      alive = false;
    };
  }, [client]);
  const save = async (rule: UsageRule, scope: UsageRuleScope): Promise<void> => {
    await session.setUsageRule(rule);
    await session.setUsageRuleScope({ id: rule.id, ...scope });
    // Another one's editor may be open by now, with what is being written in it.
    setEditing((now) => (now?.id === rule.id ? null : now));
    reload();
  };
  const act = (work: Promise<unknown>): Promise<void> => {
    setFailure(null);
    return work
      .then(reload)
      .catch((caught: unknown) => setFailure(problemWords(caught, RULES_LATER, "change the rule")));
  };
  if (rules === null) return <p className="text-[0.8125rem] text-t3">{problem ?? "Loading…"}</p>;
  return (
    <div className="flex flex-col gap-2">
      {rules.rules.length === 0 && editing === null && (
        <p className="text-[0.8125rem] text-t3">
          No rules yet. A rule pauses selected chats, or all chats of a provider, while a condition
          applies. Conditions are the use of a window, the pace and the time of day.
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {rules.rules.map(({ rule, held }) =>
          editing?.id === rule.id ? (
            <li key={rule.id}>
              <RuleEditor
                rule={editing}
                scope={scopes.get(editing.id) ?? LISTED_CHATS}
                providers={providers}
                running={running}
                onSave={save}
                onCancel={() => setEditing(null)}
              />
            </li>
          ) : (
            <li
              key={rule.id}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-l2 px-3 py-2"
            >
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-[0.8125rem] font-medium text-t1">{rule.name}</span>
                <span className="text-xs text-t3">{conditionWords(rule)}</span>
                <span className="text-xs text-t3">
                  {scopeWords(rule, scopes.get(rule.id) ?? LISTED_CHATS)}
                  {held.length > 0 ? ` · ${held.length} paused now` : ""}
                </span>
              </div>
              <Switch
                aria-label={`${rule.name} on`}
                checked={rule.enabled}
                onCheckedChange={(enabled) => act(session.setUsageRule({ ...rule, enabled }))}
              />
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Edit ${rule.name}`}
                onClick={() => setEditing(rule)}
              >
                <Pencil />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove ${rule.name}`}
                onClick={() => act(session.removeUsageRule({ id: rule.id }))}
              >
                <Trash2 />
              </Button>
            </li>
          ),
        )}
      </ul>
      {editing !== null && !rules.rules.some(({ rule }) => rule.id === editing.id) ? (
        <RuleEditor
          rule={editing}
          scope={scopes.get(editing.id) ?? LISTED_CHATS}
          providers={providers}
          running={running}
          onSave={save}
          onCancel={() => setEditing(null)}
        />
      ) : (
        editing === null && (
          <Button
            variant="secondary"
            className="self-start"
            onClick={() => setEditing({ id: crypto.randomUUID(), ...NEW_RULE })}
          >
            <Plus />
            New rule
          </Button>
        )
      )}
      <p className="text-xs text-t3">Times are in the server's time zone ({rules.timeZone}).</p>
      {problem !== null && <p className="text-xs text-t3">{problem}</p>}
      {failure !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {failure}
        </p>
      )}
    </div>
  );
}

/** The held chats: why each waits and until when, and the reader's say over it. */
export function HeldSection({
  client,
  running,
  held,
  rules,
  problem,
  reload,
}: {
  readonly client: AppClient;
  readonly running: readonly RunningChat[];
  readonly held: UsageQueueResult | null;
  readonly rules: readonly UsageRule[];
  readonly problem: string | null;
  readonly reload: () => void;
}): ReactNode {
  const { pressed, press, failure } = useHeldPresses(client, held, reload);
  if (held === null) return <p className="text-[0.8125rem] text-t3">{problem ?? "Loading…"}</p>;
  if (held.chats.length === 0)
    return (
      <LastRead problem={problem}>
        <p className="text-[0.8125rem] text-t3">No chats are paused by rules.</p>
      </LastRead>
    );
  const now = Date.now();
  return (
    <LastRead problem={problem}>
      <ul className="flex flex-col gap-2">
        {held.chats.map((chat) => {
          const name = chatName(chat.id, running);
          const as = pressed(chat.id);
          return (
            <li
              key={chat.id}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-l2 px-3 py-2"
            >
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[0.8125rem] font-medium text-t1">{name}</span>
                <span className="text-xs text-t3">{holdWords(chat.hold, rules, now)}</span>
                {chat.hold.since !== undefined && (
                  <span className="text-xs text-t3">{cacheWords(chat.hold.since, now)}</span>
                )}
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={as !== undefined}
                onClick={() => press(chat.id, "continueHeld")}
              >
                {as === "continueHeld" ? "Continuing…" : "Continue now"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={as !== undefined}
                onClick={() => press(chat.id, "skipHeld")}
              >
                {as === "skipHeld" ? "Skipping…" : "Skip"}
              </Button>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-t3">Skip keeps a chat paused until you resume it.</p>
      {failure !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {failure}
        </p>
      )}
    </LastRead>
  );
}

/** What the rules did, newest first: the chat, what happened, when, and the rule and condition that held it. */
export function ActivitySection({
  activity,
  running,
  rules,
  problem,
}: {
  readonly activity: UsageActivityResult | null;
  readonly running: readonly RunningChat[];
  readonly rules: readonly UsageRule[];
  readonly problem: string | null;
}): ReactNode {
  const [all, setAll] = useState(false);
  if (activity === null) return <p className="text-[0.8125rem] text-t3">{problem ?? "Loading…"}</p>;
  if (activity.entries.length === 0)
    return (
      <LastRead problem={problem}>
        <p className="text-[0.8125rem] text-t3">No activity yet. No rule has paused a chat.</p>
      </LastRead>
    );
  const now = Date.now();
  const shown = all ? activity.entries : activity.entries.slice(0, ACTIVITY_SHOWN);
  return (
    <LastRead problem={problem}>
      <ol className="flex flex-col">
        {shown.map((entry, index) => {
          const by =
            entry.rule === null
              ? "Chat limit"
              : entry.rule === USAGE_BUDGET_HOLD_RULE
                ? "Chat budget"
                : (rules.find((each) => each.id === entry.rule)?.name ?? "Removed rule");
          const reason = entry.reason === null ? "" : `: ${REASON_WORDS[entry.reason]}`;
          return (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: two entries can match in time, chat and action; the place tells them apart
              key={`${entry.at}-${entry.id}-${entry.action}-${index}`}
              className="flex flex-col border-b border-l2 py-1.5 last:border-b-0"
            >
              <span className="text-[0.8125rem] text-t1">
                <span className="font-medium">{chatName(entry.id, running)}</span> ·{" "}
                {ACTIVITY_WORDS[entry.action]}
              </span>
              <span className="text-xs text-t3">
                {begun(moment(entry.at, now))} · {by}
                {reason}
              </span>
            </li>
          );
        })}
      </ol>
      {!all && activity.entries.length > ACTIVITY_SHOWN && (
        <Button variant="ghost" size="sm" className="self-start" onClick={() => setAll(true)}>
          Show all {activity.entries.length}
        </Button>
      )}
    </LastRead>
  );
}

/** The share's one-time link into omp's statistics on this device; an ended share takes the section back to its button. */
function StatsLink({
  client,
  share,
  onEnded,
}: {
  readonly client: AppClient;
  readonly share: Share;
  readonly onEnded: () => void;
}): ReactNode {
  const { url, used, ended } = useShareLink(client, share.id);
  useEffect(() => {
    if (ended) onEnded();
  }, [ended, onEnded]);
  if (url === null)
    return (
      <Button variant="secondary" className="self-start" disabled>
        <ExternalLink /> Open omp's statistics
      </Button>
    );
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={used}
      className={`${buttonVariants({ variant: "secondary" })} self-start`}
    >
      <ExternalLink /> Open omp's statistics
    </a>
  );
}

/**
 * omp's statistics (#2836 D6, D7): in brief here, read from omp's own page on the server; the full page (tools, errors,
 * traces) opens through a share of its own, on an address of its own.
 */
function StatsSection({ client }: { readonly client: AppClient }): ReactNode {
  const [share, setShare] = useState<Share | null>(null);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ended = useCallback(() => setShare(null), []);
  const start = (): void => {
    setStarting(true);
    setProblem(null);
    client
      .port(SharesPort)
      .shareStats({})
      .then(setShare)
      .catch((failure: unknown) =>
        setProblem(
          problemWords(
            failure,
            "This server cannot show omp's statistics yet. Update the server.",
            "start omp's statistics",
          ),
        ),
      )
      .finally(() => setStarting(false));
  };
  return (
    <div className="flex flex-col gap-3">
      <StatsSummaryView client={client} />
      {share === null ? (
        <Button variant="secondary" className="self-start" disabled={starting} onClick={start}>
          {starting ? "Starting omp's statistics…" : "Show omp's statistics"}
        </Button>
      ) : (
        <StatsLink client={client} share={share} onEnded={ended} />
      )}
      {problem !== null && (
        <p role="alert" className="text-xs text-bad-ink">
          {problem}
        </p>
      )}
    </div>
  );
}

/** The dashboard's parts, in the order the page shows them; the section bar scrolls to each. */
const PARTS = [
  { id: "overview", label: "Overview" },
  { id: "workbench", label: "Workbench" },
  { id: "chats", label: "Chats" },
  { id: "tasks", label: "Tasks" },
  { id: "usage", label: "Usage" },
  { id: "statistics", label: "Statistics" },
  { id: "speed", label: "Speed" },
  { id: "todo", label: "To do" },
] as const;

/** A part of the page, a card of its sections: its id is the section bar's anchor; its sections carry the names. */
/** One of the page's parts: its place at once, what is in it once it is its turn to be drawn (`useStages`). */
function Part({
  id,
  drawn = true,
  children,
}: {
  readonly id: string;
  readonly drawn?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div
      id={`dashboard-${id}`}
      className="scroll-mt-2 overflow-hidden rounded-lg border border-l2 bg-panel"
    >
      {drawn && children}
    </div>
  );
}

/**
 * The dashboard's page (#2836, D7): the to-do list for you and your chats; the accounts' usage windows and their pace,
 * the rules that pause and continue chats on conditions, the chats they hold, what they did; and omp's
 * statistics. On a computer it is a place in the middle of the window (`DashboardPlace`); on a phone it fills the screen
 * (`DashboardPage`), its title given as `heading`. A wide one shows the to-do list beside the rest.
 */
export function DashboardBody({
  client,
  heading,
  back,
  onOpenChat,
}: {
  readonly client: AppClient;
  /** The page's title; a phone's sheet gives its dialog's own. */
  readonly heading?: ReactNode;
  /** A phone's ‹ Chats. */
  readonly back?: ReactNode;
  /** Opens a chat the page links to. */
  readonly onOpenChat?: (target: ChatTarget) => void;
}): ReactNode {
  const running = useRunningChats(client);
  const models = useModels(client, running);
  const { rules, held, activity, rulesProblem, heldProblem, activityProblem, reload } =
    useUsageControl(client, running);
  const ruleList = rules?.rules.map(({ rule }) => rule) ?? [];
  const page = useRef<HTMLDivElement>(null);
  // Shown again, the page is where it was: not every browser keeps the scroll of what it did not show.
  const scrolledTo = useRef(0);
  useLayoutEffect(() => {
    // At its top nothing is to be done, and setting it costs a layout of the whole page.
    if (page.current !== null && scrolledTo.current > 0)
      page.current.scrollTop = scrolledTo.current;
  }, []);
  const go = (id: string): void => {
    const part = page.current?.querySelector<HTMLElement>(`#dashboard-${id}`);
    if (page.current !== null && part) stayAt(page.current, part);
  };
  // A briefing's thread link, or a question's row: the Workbench picks that thread and comes into view.
  const workbench = useRef<HTMLDivElement>(null);
  const [threadAsk, setThreadAsk] = useState<ThreadAsk | null>(null);
  const showThread = useCallback((id: string, entry?: string): void => {
    setThreadAsk({ id, at: Date.now(), ...(entry === undefined ? {} : { entry }) });
    if (page.current !== null && workbench.current !== null)
      stayAt(page.current, workbench.current);
  }, []);
  const openThread = useCallback((id: string): void => showThread(id), [showThread]);
  // From the top of the page down; Workbench, the longest, is one of its own.
  const drawn = useStages(6);
  return (
    <div data-tour="dashboard" className="flex h-full min-h-0 flex-col bg-l0">
      <header className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-l2 px-2 py-1">
        {back}
        {heading ?? <h2 className="px-2 text-base font-medium text-t1">Dashboard</h2>}
        {/* At the bar's end, on a phone beside the title: in sight wherever the page is scrolled to. */}
        <AnswerEveryChat
          client={client}
          onOpenChat={onOpenChat}
          className="ml-auto sm:order-last"
        />
        <nav
          aria-label="Dashboard parts"
          className="flex max-w-full gap-1 overflow-x-auto [scrollbar-width:none]"
        >
          {PARTS.map((part) => (
            <Button
              key={part.id}
              variant="ghost"
              size="sm"
              className="shrink-0 text-t2 max-sm:h-11 tablet:h-11"
              onClick={() => go(part.id)}
            >
              {part.label}
            </Button>
          ))}
        </nav>
      </header>
      <div
        ref={page}
        onScroll={(event) => {
          if (event.target === event.currentTarget)
            scrolledTo.current = event.currentTarget.scrollTop;
        }}
        className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        <div className="mx-auto grid w-full max-w-[1400px] gap-4 p-3 sm:p-4 @5xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] @5xl:items-start">
          <section
            id="dashboard-overview"
            aria-label="Overview"
            className="min-w-0 scroll-mt-2 @5xl:col-span-2"
          >
            <Overview client={client} running={running} />
          </section>
          <div className="min-w-0 @5xl:col-span-2">
            <Part id="workbench">
              <Section
                title="Briefing"
                hint="A summary of all chats, written every morning at 9:00. It shows what needs your attention, what is in progress, what was done and what is inactive. Select a title to open its thread."
              >
                <ThreadLinkContext value={openThread}>
                  <DashboardBriefing client={client} />
                </ThreadLinkContext>
              </Section>
              <Section
                title="Workbench"
                hint="The threads of all chats, one for each plan, feature, bug or question. Select one to read it, answer its questions and reply."
              >
                <div ref={workbench} className="scroll-mt-2">
                  {drawn >= 2 ? (
                    <DashboardWorkbench
                      client={client}
                      open={threadAsk}
                      {...(onOpenChat === undefined ? {} : { onOpenChat })}
                    />
                  ) : (
                    <div className={WORKBENCH_HEIGHT} />
                  )}
                </div>
              </Section>
              <Section
                title="Questions"
                hint="Chats that omp stopped to ask you a question. They continue when you answer here."
              >
                <QuestionsSection
                  client={client}
                  {...(onOpenChat === undefined ? {} : { onOpenChat })}
                />
              </Section>
              {sortsQuestions(client) && (
                <Section
                  title="Questions in threads"
                  hint="Questions from your chats in Workbench, grouped by what is required from you. Select one to open it."
                >
                  <QuestionsInThreads client={client} onOpen={showThread} />
                </Section>
              )}
            </Part>
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <Part id="chats" drawn={drawn >= 3}>
              <Section
                title="Chats"
                hint="All running chats with their current action, model and share of the usage window."
              >
                <ChatsSection
                  client={client}
                  running={running}
                  {...(onOpenChat === undefined ? {} : { onOpenChat })}
                />
              </Section>
            </Part>
            <Part id="tasks" drawn={drawn >= 3}>
              <Section
                title="Tasks"
                hint="Messages for your chats, sent in this order. Each one is sent when its chat is idle, after the usage window resets, or at a set time."
              >
                <TasksSection
                  client={client}
                  running={running}
                  {...(onOpenChat === undefined ? {} : { onOpenChat })}
                />
              </Section>
            </Part>
            <Part id="todo" drawn={drawn >= 4}>
              <Section
                title="To-do list"
                hint="For you and your chats' agents, shared by all chats. Each chat also has its own to-do list."
              >
                <TodoSection
                  client={client}
                  {...(onOpenChat === undefined ? {} : { onOpenChat })}
                />
              </Section>
            </Part>
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <Part id="usage" drawn={drawn >= 5}>
              <Section title="Usage windows" hint="Your accounts' windows as omp reports them.">
                <AccountsSection
                  client={client}
                  foot={(provider) => {
                    const chats = running.filter(
                      (chat) => models.get(chat.threadId)?.provider === provider,
                    );
                    return (
                      chats.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2">
                          <HoldChats client={client} chats={chats} provider={provider} />
                        </div>
                      )
                    );
                  }}
                />
              </Section>
              <Section
                title="Last 24 hours"
                hint="The use of each window over the last 24 hours, as checked by the server."
              >
                <WindowsOverTheDay client={client} />
              </Section>
              <Section
                title="Share per chat"
                hint="Each provider's 5-hour window, divided among the chats that used it."
              >
                <ChatParts client={client} running={running} />
              </Section>
              <Section title="Pace" hint="Based on the server's usage checks of the last hour.">
                <PaceSection client={client} />
              </Section>
              <Section
                title="Rules"
                hint="Pause chats while a condition applies, and continue them when no condition applies."
              >
                <RulesSection
                  client={client}
                  running={running}
                  rules={rules}
                  problem={rulesProblem}
                  reload={reload}
                />
              </Section>
              <Section
                title="Paused by rules"
                hint="Chats that the rules paused. They continue together when no condition applies."
              >
                <HeldSection
                  client={client}
                  running={running}
                  held={held}
                  rules={ruleList}
                  problem={heldProblem}
                  reload={reload}
                />
              </Section>
              <Section title="Activity" hint="Actions of the rules, newest first.">
                <ActivitySection
                  activity={activity}
                  running={running}
                  rules={ruleList}
                  problem={activityProblem}
                />
              </Section>
            </Part>
            <Part id="statistics" drawn={drawn >= 6}>
              <Section
                title="Statistics"
                hint="A summary of omp's own statistics, as shown by /stats. The full page also shows tools, errors and traces."
              >
                <StatsSection client={client} />
              </Section>
            </Part>
            <Part id="speed" drawn={drawn >= 6}>
              <Section
                title="Speed"
                hint="Noticeable delays in the app per minute of use, such as long waits, stutters and unexpected movement. The goal is zero."
              >
                <SpeedSection client={client} />
              </Section>
            </Part>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The dashboard on a phone: the whole screen, as the settings are, with ‹ Chats. */
export function DashboardPage({
  client,
  open,
  onOpenChange,
  onOpenChat,
}: {
  readonly client: AppClient;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Opens a chat the page links to; the page closes first. */
  readonly onOpenChat: (target: ChatTarget) => void;
}): ReactNode {
  const close = (): void => onOpenChange(false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <DialogContent
          showCloseButton={false}
          className="fixed inset-0 flex h-full max-h-none w-full max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 pt-(--safe-top) pr-(--safe-right) pb-(--safe-bottom) pl-(--safe-left) ring-0 sm:max-w-none"
        >
          <DashboardBody
            client={client}
            heading={<DialogTitle className="text-base">Dashboard</DialogTitle>}
            back={
              <Button variant="ghost" className="h-11 shrink-0 text-t2" onClick={close}>
                <ChevronLeft />
                Chats
              </Button>
            }
            onOpenChat={(target) => {
              close();
              onOpenChat(target);
            }}
          />
          <UndoLine />
        </DialogContent>
      )}
    </Dialog>
  );
}
