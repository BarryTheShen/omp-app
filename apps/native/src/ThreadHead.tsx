/**
 * A Workbench thread's head, as the omp app's: its title (a tap renames it), state and kind (a tap changes the kind),
 * who opened it and when, its tags (a tap takes one off, + Tag adds one), the chats it is shared with, its steps, its
 * links (a page opens in Safari, a chat in the app), the thread it is part of and its sub-threads, Close thread or
 * Reopen, and Open its chat when another chat has it.
 */

import type { AppClient } from "@omp-app/client";
import {
  type ThreadId,
  WORK_THREAD_TAGS_MAX,
  type WorkThreadEntry,
  type WorkThreadLink,
  type WorkThreadProgress,
  type WorkThreadSummary,
  WorkThreadTag,
} from "@omp-app/contracts";
import { useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import type { Due } from "../../ui/src/panels/workbench/etas";
import { isStandIn } from "../../ui/src/panels/workbench/outbox";
import { chatName, hereOf } from "../../ui/src/panels/workbench/shares";
import { threadEdits } from "../../ui/src/panels/workbench/threadEdits";
import { isOpen, subsOf, waitsOnYou } from "../../ui/src/panels/workbench/threads";
import {
  authorName,
  kindLabel,
  SORTED_KINDS,
  STATE_LABELS,
  tagsInUse,
  titleOf,
} from "../../ui/src/panels/workbench/words";
import { showSheet } from "./actionSheet";
import { Icon } from "./chrome";
import { useThreads } from "./inView";
import { openOutside } from "./outside";
import { ThreadChats, useSharedWith } from "./ThreadChats";
import { colors } from "./theme";
import { useThreadsNamed } from "./threadIds";
import type { ThreadToOpen } from "./threadLinks";
import { DueText, KindMark, ProgressLine } from "./threadMarks";

const say = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);
const WHEN = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const NO_THREADS: readonly WorkThreadSummary[] = [];

export function ThreadHead({
  client,
  summary,
  due,
  plan,
  entries,
  chatId,
  onOpenThread,
  onOpenChat,
}: {
  client: AppClient;
  summary: WorkThreadSummary;
  due: Due | null;
  /** How its plan stands (`usePlanWords`). */
  plan: string | null;
  entries: readonly WorkThreadEntry[];
  /** The chat the Workbench was opened from; null from the dashboard (every chat's Workbench). */
  chatId: ThreadId | null;
  onOpenThread: (thread: ThreadToOpen) => void;
  onOpenChat: (threadId: ThreadId) => void;
}) {
  // Workbench's whole list: the parent's title, the sub-threads, the tags in use.
  const threads = useThreads(client, ({ list }) => list?.threads ?? NO_THREADS);
  const shared = useSharedWith(client, summary.id);
  const steps = useThreads(client, ({ shares }) => shares[summary.id]?.steps);
  const chats = useThreads(client, ({ list }) => list);
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setBusy] = useState(false);
  // The server cannot change one it does not have yet.
  const arriving = isStandIn(summary.id);
  const busy = working || arriving;
  const run = (work: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    work()
      .catch((failure: unknown) => setProblem(say(failure)))
      .finally(() => setBusy(false));
  };
  const edits = threadEdits(client);
  const id = summary.id;
  const tags = summary.tags ?? [];
  const created = entries.find((entry) => entry.type === "created");
  const parent =
    summary.parent == null ? undefined : threads.find((one) => one.id === summary.parent);
  const subs = threads.filter((one) => one.parent === id);
  const subCount = subsOf(threads, id);
  const briefing = summary.kind === "briefing";

  const chooseKind = () => {
    if (briefing) return;
    showSheet(
      {
        title: "Kind",
        options: [
          ...SORTED_KINDS.map((kind) => `${kind === summary.kind ? "✓ " : ""}${kindLabel(kind)}`),
          "Cancel",
        ],
        cancelButtonIndex: SORTED_KINDS.length,
      },
      (index) => {
        const kind = SORTED_KINDS[index];
        if (kind !== undefined && kind !== summary.kind) run(() => edits.setKind(id, kind));
      },
    );
  };

  const setTags = (next: readonly string[]) => run(() => edits.setTags(id, next));
  const addTag = () => {
    const offered = tagsInUse(threads)
      .filter((tag) => !tags.includes(tag))
      .slice(0, 8);
    const make = () =>
      Alert.prompt("New tag", "Letters and digits, then . - _ (32 at most).", (typed) => {
        const parsed = WorkThreadTag.safeParse((typed ?? "").trim().toLowerCase());
        if (!parsed.success) setProblem("Letters and digits, then . - _ (32 at most).");
        else setTags([...tags, parsed.data]);
      });
    if (offered.length === 0) {
      make();
      return;
    }
    showSheet(
      {
        title: "Tag",
        options: [...offered, "New tag…", "Cancel"],
        cancelButtonIndex: offered.length + 1,
      },
      (index) => {
        const tag = offered[index];
        if (tag !== undefined) setTags([...tags, tag]);
        else if (index === offered.length) make();
      },
    );
  };

  // As the web's ThreadTitle: an empty or unchanged name keeps the old one; a briefing keeps its name.
  const rename = () =>
    Alert.prompt(
      "Rename thread",
      undefined,
      (typed) => {
        const title = (typed ?? "").trim();
        if (title !== "" && title !== summary.title) run(() => edits.rename(id, title));
      },
      "plain-text",
      summary.title,
    );

  return (
    <View style={styles.head}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${summary.title}. Rename`}
        disabled={busy || briefing}
        onPress={rename}
      >
        <Text style={styles.title} accessibilityRole="header">
          {summary.title}
        </Text>
      </Pressable>
      {plan === null ? null : <Text style={styles.meta}>{plan}</Text>}
      <View style={styles.row}>
        <View style={[styles.badge, isOpen(summary) ? styles.open : styles.closed]}>
          <Text style={[styles.badgeText, isOpen(summary) ? styles.openText : styles.closedText]}>
            {STATE_LABELS[summary.state]}
          </Text>
        </View>
        {waitsOnYou(summary) ? <Text style={styles.waits}>Waiting on you</Text> : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Kind: ${kindLabel(summary.kind)}`}
          disabled={arriving || briefing}
          onPress={chooseKind}
          style={styles.kind}
        >
          <KindMark kind={summary.kind} color={colors.text} size={13} />
          <Text style={styles.kindText}>{kindLabel(summary.kind)}</Text>
          {briefing ? null : <Icon name="chevron.down" size={9} color={colors.muted} />}
        </Pressable>
      </View>
      {created === undefined ? null : (
        <Text style={styles.meta}>
          opened {WHEN.format(created.at)} by{" "}
          {authorName(created.by, hereOf(summary.owner, shared, chatId))}
        </Text>
      )}
      {briefing ? null : (
        <View style={styles.tags} accessibilityLabel="Tags">
          {tags.map((tag) => (
            <Pressable
              key={tag}
              accessibilityRole="button"
              accessibilityLabel={`Remove tag ${tag}`}
              disabled={arriving}
              onPress={() => setTags(tags.filter((one) => one !== tag))}
              style={styles.tag}
            >
              <Text style={styles.tagText}>{tag}</Text>
              <Icon name="xmark" size={8} color={colors.muted} />
            </Pressable>
          ))}
          {tags.length >= WORK_THREAD_TAGS_MAX ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add a tag"
              disabled={arriving}
              onPress={addTag}
              style={styles.tag}
            >
              <Text style={styles.tagText}>+ Tag</Text>
            </Pressable>
          )}
        </View>
      )}
      {briefing || !client.hasCapability("host.threads-shared") ? null : (
        <ThreadChats
          client={client}
          summary={summary}
          chatId={chatId}
          busy={busy}
          run={run}
          onOpenChat={onOpenChat}
        />
      )}
      {summary.progress === null ? null : (
        <Steps
          progress={summary.progress}
          whose={(step) => {
            const of = steps?.[step];
            return of === undefined ? null : of === chatId ? "This chat" : chatName(chats, of);
          }}
        />
      )}
      <DueText due={due} />
      {(summary.links ?? []).length === 0 ? null : (
        <View style={styles.links} accessibilityLabel="Links">
          {(summary.links ?? []).map((link) => (
            <LinkLine
              key={JSON.stringify(link)}
              link={link}
              onOpenChat={onOpenChat}
              // (One closed long ago is not in the list: its page reads it.)
              onOpenThread={(linked) =>
                onOpenThread(threads.find((one) => one.id === linked) ?? { id: linked, title: "" })
              }
            />
          ))}
        </View>
      )}
      {parent === undefined ? null : (
        <Pressable accessibilityRole="button" onPress={() => onOpenThread(parent)} hitSlop={6}>
          <Text style={styles.link}>
            Part of {titleOf(threads, summary.parent) ?? parent.title}
          </Text>
        </Pressable>
      )}
      {subs.length === 0 ? null : (
        <View style={styles.subs} accessibilityLabel="Sub-threads">
          <Text style={styles.meta}>
            Sub-threads · {subCount.closed}/{subCount.total} closed
          </Text>
          {subs.map((sub) => (
            <Pressable
              key={sub.id}
              accessibilityRole="button"
              onPress={() => onOpenThread(sub)}
              style={({ pressed }) => [styles.sub, pressed && styles.pressed]}
            >
              <KindMark kind={sub.kind} />
              <Text style={[styles.subText, !isOpen(sub) && styles.closedText]} numberOfLines={1}>
                {sub.title}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      <View style={styles.row}>
        <Button
          label={isOpen(summary) ? "Close thread" : "Reopen"}
          disabled={busy}
          onPress={() => run(() => edits.setState(id, isOpen(summary) ? "closed" : "open"))}
        />
        {summary.owner !== null &&
        summary.owner !== chatId &&
        !shared.some((chat) => chat === chatId) ? (
          <Button
            label="Open its chat"
            disabled={false}
            onPress={() => onOpenChat(summary.owner as ThreadId)}
          />
        ) : null}
      </View>
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
    </View>
  );
}

/** A thread's steps: "Step 3 of 5: Proxy" with its bar; a tap shows the whole plan, done ones ticked. */
function Steps({
  progress,
  whose,
}: {
  progress: WorkThreadProgress;
  /** Whose a step is, by name, in a thread chats share. */
  whose: (step: string) => string | null;
}) {
  const [open, setOpen] = useState(false);
  const named = useThreadsNamed();
  const steps = progress.steps ?? [];
  const all = progress.done >= progress.total;
  const next = steps[progress.done];
  if (steps.length === 0) return <ProgressLine progress={progress} />;
  return (
    <View style={styles.steps}>
      <Pressable accessibilityRole="button" onPress={() => setOpen(!open)} style={styles.row}>
        <Icon name={open ? "chevron.down" : "chevron.right"} size={10} color={colors.muted} />
        <Text style={styles.stepsHead}>
          {all
            ? `All ${progress.total} steps done`
            : `Step ${progress.done + 1} of ${progress.total}`}
          {all || next === undefined ? "" : `: ${named(next)}`}
        </Text>
      </Pressable>
      <ProgressLine progress={progress} />
      {open ? (
        <View accessibilityLabel="Steps" style={styles.checklist}>
          {steps.map((step, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a plan's steps keep their order
            <View key={index} style={styles.row}>
              <Icon
                name={
                  index < progress.done
                    ? "checkmark.circle.fill"
                    : index === progress.done
                      ? "circle.dotted.circle"
                      : "circle"
                }
                size={13}
                color={index === progress.done ? colors.accent : colors.muted}
              />
              <Text style={[styles.step, index < progress.done && styles.done]}>
                {named(step)}
                {whose(step) === null ? null : <Text style={styles.whose}> · {whose(step)}</Text>}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** A link as a line: a page opens in Safari; a commit and a release are named; a chat and another thread open here. */
export function LinkLine({
  link,
  onOpenChat,
  onOpenThread,
}: {
  link: WorkThreadLink;
  onOpenChat: (threadId: ThreadId) => void;
  onOpenThread: (id: WorkThreadSummary["id"]) => void;
}) {
  switch (link.kind) {
    case "issue":
    case "url":
      return (
        <Pressable accessibilityRole="link" onPress={() => openOutside(link.url)} hitSlop={4}>
          <Text style={styles.link} numberOfLines={1}>
            {link.title ?? link.url}
          </Text>
        </Pressable>
      );
    case "commit":
      return <Text style={[styles.meta, styles.mono]}>{link.sha.slice(0, 9)}</Text>;
    case "release":
      return <Text style={styles.meta}>Release {link.version}</Text>;
    case "chat":
      return (
        <Pressable accessibilityRole="link" onPress={() => onOpenChat(link.threadId)} hitSlop={4}>
          <Text style={styles.link}>{link.title ?? "Open the chat"}</Text>
        </Pressable>
      );
    case "thread":
      return (
        <Pressable accessibilityRole="link" onPress={() => onOpenThread(link.id)} hitSlop={4}>
          <Text style={styles.link}>{link.title ?? "Open the thread"}</Text>
        </Pressable>
      );
  }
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
  head: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, gap: 8 },
  title: { color: colors.text, fontSize: 20, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 },
  open: { backgroundColor: "rgba(111,191,115,0.16)" },
  closed: { backgroundColor: colors.surface },
  badgeText: { fontSize: 12, fontWeight: "600" },
  openText: { color: "#6fbf73" },
  closedText: { color: colors.muted },
  waits: { color: colors.warning, fontSize: 12, fontWeight: "600" },
  kind: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  kindText: { color: colors.text, fontSize: 12 },
  meta: { color: colors.muted, fontSize: 13 },
  mono: { fontFamily: "Menlo" },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  tag: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  tagText: { color: colors.text, fontSize: 12 },
  steps: { gap: 6 },
  stepsHead: { color: colors.text, fontSize: 14, flexShrink: 1 },
  checklist: { gap: 4, paddingLeft: 14 },
  step: { color: colors.text, fontSize: 14, flexShrink: 1 },
  done: { color: colors.muted, textDecorationLine: "line-through" },
  whose: { color: colors.muted },
  links: { gap: 4 },
  link: { color: colors.accent, fontSize: 14 },
  subs: { gap: 4 },
  sub: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 },
  subText: { flex: 1, color: colors.text, fontSize: 14 },
  pressed: { opacity: 0.6 },
  button: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  buttonText: { color: colors.text, fontSize: 14, fontWeight: "500" },
  problem: { color: colors.danger, fontSize: 13 },
});
