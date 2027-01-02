/**
 * The dashboard's Usage, as the web app's (`apps/ui/src/dashboard/DashboardPage.tsx`, `UsageCharts.tsx`): your
 * accounts' windows with Pause chats and Continue chats; each window's use over the day; each provider's 5-hour window
 * split among the chats; the pace; the rules that pause chats while a condition holds (on or off, edit, remove, new);
 * the queue of held chats (move, Continue now, Skip); and what the rules did.
 */

import type { AppClient } from "@omp-app/client";
import {
  ChatSessionPort,
  type RunningChat,
  type ThreadId,
  USAGE_BUDGET_HOLD_RULE,
  UsageLimitStore,
  type UsageRule,
  type UsageRuleScope,
  type UsageRulesResult,
} from "@omp-app/contracts";
import { type ReactNode, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { begun, clock, moment } from "../../../ui/src/clock";
import { useHistory, useShares } from "../../../ui/src/dashboard/chatsUsage";
import { useOtherAccounts } from "../../../ui/src/dashboard/limits";
import { problemWords } from "../../../ui/src/dashboard/problems";
import {
  ACTIVITY_SHOWN,
  ACTIVITY_WORDS,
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
} from "../../../ui/src/dashboard/usageControl";
import { OMP } from "../../../ui/src/ompName";
import { partWords, spendWords } from "../../../ui/src/panels/usage/usage-words";
import { AppSwitch } from "../AppSwitch";
import { showSheet } from "../actionSheet";
import { colors } from "../theme";
import { AccountsSection } from "../UsageTab";
import { Button, Heading, kit, seriesColor } from "./kit";

/** The most readings a window's day shows as columns: the newest. */
const COLUMNS = 72;

function Part({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <View style={styles.section} accessibilityLabel={title}>
      <Heading>{title}</Heading>
      <Text style={kit.note}>{hint}</Text>
      {children}
    </View>
  );
}

export function UsagePart({
  client,
  running,
}: {
  client: AppClient;
  running: readonly RunningChat[];
}) {
  const control = useUsageControl(client, running);
  const others = useOtherAccounts(client);
  return (
    <View style={kit.part}>
      <Part title="Usage windows" hint="Your accounts' windows as their providers report them.">
        <AccountsSection client={client} />
      </Part>
      {others.map(({ harness, name, providers }) => (
        <Part
          key={harness}
          title={`Usage windows in ${name}`}
          hint={`Of the accounts ${name} is signed in to, where ${OMP} is signed in to another.`}
        >
          <AccountsSection
            client={client}
            harness={harness}
            only={providers.map(({ providerId }) => providerId)}
          />
        </Part>
      ))}
      <Part
        title="Last 24 hours"
        hint="The use of each window over the last 24 hours, as checked by the server."
      >
        <OverTheDay client={client} />
      </Part>
      <Part
        title="Share per chat"
        hint="Each provider's 5-hour window, divided among the chats that used it."
      >
        <ChatParts client={client} running={running} />
      </Part>
      <Part title="Pace" hint="Based on the server's usage checks of the last hour.">
        <Pace client={client} />
      </Part>
      <Part
        title="Rules"
        hint="Pause chats while a condition applies, and continue them when no condition applies."
      >
        <Rules
          client={client}
          running={running}
          rules={control.rules}
          problem={control.rulesProblem}
          reload={control.reload}
        />
      </Part>
      <Part
        title="Paused by rules"
        hint="Chats that the rules paused. They continue together when no condition applies."
      >
        <Held client={client} running={running} control={control} />
      </Part>
      <Part title="Activity" hint="Actions of the rules, newest first.">
        <Activity running={running} control={control} />
      </Part>
    </View>
  );
}

/** Each window's use over the last day: its readings as columns, the newest at the right. */
function OverTheDay({ client }: { client: AppClient }) {
  const history = useHistory(client);
  if (history === null) return <Text style={kit.muted}>Loading…</Text>;
  const windows = history.windows.filter((window) => window.readings.length >= 2);
  if (windows.length === 0)
    return (
      <Text style={kit.muted}>
        Not enough usage data yet. The server checks your accounts every 5 minutes, and every minute
        near a limit.
      </Text>
    );
  return (
    <>
      {windows.map((window, index) => {
        const readings = window.readings.slice(-COLUMNS);
        const now = Math.round(window.readings.at(-1)?.[1] ?? 0);
        const first = readings[0]?.[0] ?? 0;
        const last = readings.at(-1)?.[0] ?? 0;
        return (
          <View
            key={`${window.providerId}-${window.label}`}
            style={kit.card}
            accessibilityLabel={`${window.providerId} ${window.label} now ${now}%, from ${clock(first)} to ${clock(last)}`}
          >
            <View style={kit.row}>
              <Text style={[kit.text, kit.grow]} numberOfLines={1}>
                {window.providerId} · {window.label}
              </Text>
              <Text style={kit.text}>{now}%</Text>
            </View>
            <View style={styles.columns}>
              {readings.map(([at, used]) => (
                <View key={at} style={styles.column}>
                  <View
                    style={{
                      height: Math.max(1, (Math.min(100, used) / 100) * 64),
                      backgroundColor: seriesColor(index),
                      borderTopLeftRadius: 1,
                      borderTopRightRadius: 1,
                    }}
                  />
                </View>
              ))}
            </View>
            <View style={kit.row}>
              <Text style={[kit.note, kit.grow]}>{clock(first)}</Text>
              <Text style={kit.note}>{clock(last)}</Text>
            </View>
          </View>
        );
      })}
    </>
  );
}

/** Each provider's 5-hour window split among the chats: a bar, a colour a chat, the part outside the app grey. */
function ChatParts({ client, running }: { client: AppClient; running: readonly RunningChat[] }) {
  const shares = useShares(client);
  if (shares === null) return <Text style={kit.muted}>Loading…</Text>;
  if (shares.providers.length === 0)
    return (
      <Text style={kit.muted}>
        The share of each chat appears after the next usage check of your accounts.
      </Text>
    );
  const nameOf = (threadId: string): string =>
    running.find((chat) => chat.threadId === threadId)?.title ?? `A chat (${threadId.slice(0, 8)})`;
  return (
    <>
      {shares.providers.map((provider) => {
        const chats = provider.chats.filter((chat) => chat.share > 0 || chat.cost > 0).slice(0, 8);
        const total = Math.max(100, provider.used);
        return (
          <View
            key={provider.providerId}
            style={kit.card}
            accessibilityLabel={`${provider.providerId}'s 5-hour window by chat`}
          >
            <Text style={kit.text}>
              {provider.providerId} · {Math.round(provider.used)}% used
            </Text>
            <View
              style={styles.stack}
              accessibilityLabel={`${chats.map((chat) => `${nameOf(chat.threadId)} ${partWords(chat.share)}`).join(", ")}${chats.length > 0 ? ", " : ""}outside the app ${partWords(provider.outside)}`}
            >
              {chats.map((chat, index) => (
                <View
                  key={chat.threadId}
                  style={{
                    width: `${(chat.share / total) * 100}%`,
                    backgroundColor: seriesColor(index),
                  }}
                />
              ))}
              <View
                style={{
                  width: `${(provider.outside / total) * 100}%`,
                  backgroundColor: colors.muted,
                }}
              />
            </View>
            {chats.map((chat, index) => (
              <View key={chat.threadId} style={kit.row}>
                <View style={[styles.swatch, { backgroundColor: seriesColor(index) }]} />
                <Text style={[kit.note, kit.grow]} numberOfLines={1}>
                  {nameOf(chat.threadId)}
                </Text>
                <Text style={kit.note}>{partWords(chat.share)}</Text>
                <Text style={[kit.note, styles.spend]}>{spendWords(chat.cost)}</Text>
              </View>
            ))}
            <View style={kit.row}>
              <View style={[styles.swatch, { backgroundColor: colors.muted }]} />
              <Text style={[kit.note, kit.grow]} numberOfLines={1}>
                Outside the app, or before {moment(provider.since)}
              </Text>
              <Text style={kit.note}>{partWords(provider.outside)}</Text>
              <View style={styles.spend} />
            </View>
          </View>
        );
      })}
      <Text style={kit.note}>
        An estimate. The growth between two usage checks is divided among the chats by what each one
        spent.
      </Text>
    </>
  );
}

/** Why a part could not be read again, under what is known of it. */
const NotRead = ({ problem }: { problem: string | null }) =>
  problem === null ? null : <Text style={kit.note}>{problem}</Text>;

function Pace({ client }: { client: AppClient }) {
  const { pace, problem } = usePace(client);
  if (pace === null) return <Text style={kit.muted}>{problem ?? "Loading…"}</Text>;
  if (pace.windows.length === 0)
    return (
      <>
        <Text style={kit.muted}>
          No usage data yet. The server stores it from the next usage check.
        </Text>
        <NotRead problem={problem} />
      </>
    );
  const now = Date.now();
  return (
    <>
      {pace.windows.map((window) => (
        <Text key={`${window.providerId}\u0000${window.label}`} style={kit.text}>
          {window.providerId}, {window.label}
          <Text style={kit.muted}> · {paceWords(window, now)}</Text>
        </Text>
      ))}
      <NotRead problem={problem} />
    </>
  );
}

function Rules({
  client,
  running,
  rules,
  problem,
  reload,
}: {
  client: AppClient;
  running: readonly RunningChat[];
  rules: UsageRulesResult | null;
  problem: string | null;
  reload: () => void;
}) {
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
  if (rules === null) return <Text style={kit.muted}>{problem ?? "Loading…"}</Text>;
  const editor = (rule: UsageRule) => (
    <RuleEditor
      key={rule.id}
      rule={rule}
      scope={scopes.get(rule.id) ?? LISTED_CHATS}
      providers={providers}
      running={running}
      onSave={save}
      onCancel={() => setEditing(null)}
    />
  );
  return (
    <>
      {rules.rules.length === 0 && editing === null ? (
        <Text style={kit.muted}>
          No rules yet. A rule pauses selected chats, or all chats of a provider, while a condition
          applies. Conditions are the use of a window, the pace and the time of day.
        </Text>
      ) : null}
      {rules.rules.map(({ rule, held }) =>
        editing?.id === rule.id ? (
          editor(editing)
        ) : (
          <View key={rule.id} style={kit.card} accessibilityLabel={rule.name}>
            <View style={kit.row}>
              <Text style={[kit.text, kit.grow]}>{rule.name}</Text>
              <AppSwitch
                accessibilityLabel={`${rule.name} on`}
                value={rule.enabled}
                onValueChange={(enabled) => act(session.setUsageRule({ ...rule, enabled }))}
              />
            </View>
            <Text style={kit.note}>{conditionWords(rule)}</Text>
            <Text style={kit.note}>
              {scopeWords(rule, scopes.get(rule.id) ?? LISTED_CHATS)}
              {held.length > 0 ? ` · ${held.length} paused now` : ""}
            </Text>
            <View style={kit.row}>
              <Button
                label="Edit"
                accessibilityLabel={`Edit ${rule.name}`}
                onPress={() => setEditing(rule)}
              />
              <Button
                label="Remove"
                accessibilityLabel={`Remove ${rule.name}`}
                onPress={() => act(session.removeUsageRule({ id: rule.id }))}
              />
            </View>
          </View>
        ),
      )}
      {editing !== null && !rules.rules.some(({ rule }) => rule.id === editing.id) ? (
        editor(editing)
      ) : editing === null ? (
        <View style={kit.row}>
          <Button
            label="New rule"
            primary
            onPress={() =>
              setEditing({
                id: `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
                ...NEW_RULE,
              })
            }
          />
        </View>
      ) : null}
      <Text style={kit.note}>Times are in the server's time zone ({rules.timeZone}).</Text>
      <NotRead problem={problem} />
      {failure === null ? null : <Text style={kit.problem}>{failure}</Text>}
    </>
  );
}

/** One condition of the editor: a switch, and its value once on. */
function Condition({
  label,
  on,
  onOn,
  children,
}: {
  label: string;
  on: boolean;
  onOn: (on: boolean) => void;
  children: ReactNode;
}) {
  return (
    <View style={styles.condition}>
      <AppSwitch accessibilityLabel={label} value={on} onValueChange={onOn} />
      <Text style={kit.text}>{label}</Text>
      {on ? children : null}
    </View>
  );
}

function Small({
  value,
  onChange,
  label,
  width = 52,
}: {
  value: string;
  onChange: (text: string) => void;
  label: string;
  width?: number;
}) {
  return (
    <TextInput
      style={[styles.small, { width }]}
      value={value}
      onChangeText={onChange}
      accessibilityLabel={label}
      keyboardType="numbers-and-punctuation"
      autoCorrect={false}
    />
  );
}

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The editor of one rule: its name, its chats and its conditions. */
function RuleEditor({
  rule,
  scope,
  providers,
  running,
  onSave,
  onCancel,
}: {
  rule: UsageRule;
  scope: UsageRuleScope;
  providers: readonly string[];
  running: readonly RunningChat[];
  onSave: (rule: UsageRule, scope: UsageRuleScope) => Promise<void>;
  onCancel: () => void;
}) {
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
  const [everyChat, setEveryChat] = useState(scope.everyChat);
  const [provider, setProvider] = useState<string | null>(scope.provider);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const listed = [
    ...running.map((chat) => chat.threadId),
    ...chats.filter((id) => !running.some((chat) => chat.threadId === id)),
  ];
  const providerChoices = [
    ...new Set([...providers, ...(scope.provider === null ? [] : [scope.provider])]),
  ];

  const pickProvider = () =>
    showSheet(
      {
        title: "With a model of",
        options: ["any provider", ...providerChoices, "Cancel"],
        cancelButtonIndex: providerChoices.length + 1,
      },
      (index) => {
        if (index === 0) setProvider(null);
        else if (providerChoices[index - 1] !== undefined)
          setProvider(providerChoices[index - 1] ?? null);
      },
    );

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
    if (hoursOn && (!CLOCK.test(from) || !CLOCK.test(to))) {
      setProblem("Enter the hours as 08:00 and 23:00.");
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
        },
        { everyChat, provider },
      );
    } catch (failure) {
      setProblem(problemWords(failure, RULES_LATER, "save the rule"));
      setSaving(false);
    }
  };

  return (
    <View style={kit.card} accessibilityLabel="Edit rule">
      <Text style={kit.note}>Name</Text>
      <TextInput
        style={styles.input}
        value={name}
        onChangeText={setName}
        maxLength={120}
        accessibilityLabel="Name"
      />
      <Text style={kit.note}>Pause when any condition applies</Text>
      <Condition label="the 5-hour window is at" on={fiveHourOn} onOn={setFiveHourOn}>
        <Small value={fiveHour} onChange={setFiveHour} label="5-hour window percent" />
        <Text style={kit.muted}>%</Text>
      </Condition>
      <Condition label="the weekly window is at" on={weeklyOn} onOn={setWeeklyOn}>
        <Small value={weekly} onChange={setWeekly} label="Weekly window percent" />
        <Text style={kit.muted}>%</Text>
      </Condition>
      <Condition label="the pace would exceed" on={paceOn} onOn={setPaceOn}>
        <Small value={pace} onChange={setPace} label="Pace percent" />
        <Text style={kit.muted}>% at the 5-hour window's reset</Text>
      </Condition>
      <Condition label="the time is between" on={hoursOn} onOn={setHoursOn}>
        <Small value={from} onChange={setFrom} label="From" width={64} />
        <Text style={kit.muted}>and</Text>
        <Small value={to} onChange={setTo} label="To" width={64} />
      </Condition>
      <Text style={kit.note}>
        Chats pause at their next step and continue when no condition applies. A chat that you
        resume manually runs until a condition applies again.
      </Text>
      <Text style={kit.note}>Chats to pause</Text>
      {(
        [
          [false, "Selected chats"],
          [true, "All chats, including new ones"],
        ] as const
      ).map(([every, label]) => (
        <Pressable
          key={label}
          accessibilityRole="radio"
          accessibilityState={{ checked: everyChat === every }}
          accessibilityLabel={label}
          onPress={() => setEveryChat(every)}
          style={styles.condition}
        >
          <Text style={styles.radio}>{everyChat === every ? "◉" : "○"}</Text>
          <Text style={kit.text}>{label}</Text>
        </Pressable>
      ))}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Provider"
        onPress={pickProvider}
        style={styles.condition}
      >
        <Text style={kit.muted}>With a model of</Text>
        <Text style={kit.text}>{provider ?? "any provider"} ▾</Text>
      </Pressable>
      {!everyChat && listed.length === 0 ? (
        <Text style={kit.muted}>No chats are running.</Text>
      ) : null}
      {everyChat
        ? null
        : listed.map((id) => {
            const checked = chats.includes(id);
            return (
              <Pressable
                key={id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked }}
                onPress={() =>
                  setChats((now) => (checked ? now.filter((each) => each !== id) : [...now, id]))
                }
                style={styles.condition}
              >
                <Text style={styles.radio}>{checked ? "☑" : "☐"}</Text>
                <Text style={kit.text}>{chatName(id, running)}</Text>
              </Pressable>
            );
          })}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
      <View style={kit.row}>
        <Button label="Save rule" primary disabled={saving} onPress={() => void save()} />
        <Button label="Cancel" onPress={onCancel} />
      </View>
    </View>
  );
}

type Control = ReturnType<typeof useUsageControl>;

/** The held chats: why each waits and until when, and the reader's say over it. */
function Held({
  client,
  running,
  control,
}: {
  client: AppClient;
  running: readonly RunningChat[];
  control: Control;
}) {
  const { held, rules, heldProblem: problem, reload } = control;
  const { pressed, press, failure } = useHeldPresses(client, held, reload);
  if (held === null) return <Text style={kit.muted}>{problem ?? "Loading…"}</Text>;
  if (held.chats.length === 0)
    return (
      <>
        <Text style={kit.muted}>No chats are paused by rules.</Text>
        <NotRead problem={problem} />
      </>
    );
  const now = Date.now();
  const ruleList = rules?.rules.map((each) => each.rule) ?? [];
  return (
    <>
      {held.chats.map((chat) => {
        const name = chatName(chat.id, running);
        const as = pressed(chat.id);
        return (
          <View key={chat.id} style={kit.card} accessibilityLabel={name}>
            <Text style={kit.text} numberOfLines={1}>
              {name}
            </Text>
            <Text style={kit.note}>{holdWords(chat.hold, ruleList, now)}</Text>
            {chat.hold.since === undefined ? null : (
              <Text style={kit.note}>{cacheWords(chat.hold.since, now)}</Text>
            )}
            <View style={styles.buttons}>
              <Button
                label={as === "continueHeld" ? "Continuing…" : "Continue now"}
                disabled={as !== undefined}
                onPress={() => press(chat.id, "continueHeld")}
              />
              <Button
                label={as === "skipHeld" ? "Skipping…" : "Skip"}
                disabled={as !== undefined}
                onPress={() => press(chat.id, "skipHeld")}
              />
            </View>
          </View>
        );
      })}
      <Text style={kit.note}>Skip keeps a chat paused until you resume it.</Text>
      <NotRead problem={problem} />
      {failure === null ? null : <Text style={kit.problem}>{failure}</Text>}
    </>
  );
}

/** What the rules did, newest first: the chat, what happened, when, and the rule and condition that held it. */
function Activity({ running, control }: { running: readonly RunningChat[]; control: Control }) {
  const [all, setAll] = useState(false);
  const { activity, rules, activityProblem: problem } = control;
  if (activity === null) return <Text style={kit.muted}>{problem ?? "Loading…"}</Text>;
  if (activity.entries.length === 0)
    return (
      <>
        <Text style={kit.muted}>No activity yet. No rule has paused a chat.</Text>
        <NotRead problem={problem} />
      </>
    );
  const now = Date.now();
  const shown = all ? activity.entries : activity.entries.slice(0, ACTIVITY_SHOWN);
  const ruleList = rules?.rules.map((each) => each.rule) ?? [];
  return (
    <>
      {shown.map((entry, index) => {
        const by =
          entry.rule === null
            ? "Chat limit"
            : entry.rule === USAGE_BUDGET_HOLD_RULE
              ? "Chat budget"
              : (ruleList.find((each) => each.id === entry.rule)?.name ?? "Removed rule");
        const reason = entry.reason === null ? "" : `: ${REASON_WORDS[entry.reason]}`;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: two entries can match in time, chat and action; the place tells them apart
          <View key={`${entry.at}-${entry.id}-${entry.action}-${index}`} style={styles.entry}>
            <Text style={kit.text}>
              {chatName(entry.id, running)} · {ACTIVITY_WORDS[entry.action]}
            </Text>
            <Text style={kit.note}>
              {begun(moment(entry.at, now))} · {by}
              {reason}
            </Text>
          </View>
        );
      })}
      {!all && activity.entries.length > ACTIVITY_SHOWN ? (
        <View style={kit.row}>
          <Button label={`Show all ${activity.entries.length}`} onPress={() => setAll(true)} />
        </View>
      ) : null}
      <NotRead problem={problem} />
    </>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  columns: { flexDirection: "row", alignItems: "flex-end", height: 66, gap: 1 },
  column: { flex: 1, justifyContent: "flex-end" },
  stack: {
    flexDirection: "row",
    height: 10,
    borderRadius: 5,
    overflow: "hidden",
    backgroundColor: colors.border,
  },
  swatch: { width: 8, height: 8, borderRadius: 2 },
  spend: { width: 64, textAlign: "right" },
  condition: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    minHeight: 40,
  },
  small: {
    color: colors.text,
    fontSize: 15,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: colors.background,
    textAlign: "center",
  },
  input: {
    color: colors.text,
    fontSize: 16,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: colors.background,
  },
  radio: { color: colors.accent, fontSize: 18 },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  entry: {
    gap: 2,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
});
