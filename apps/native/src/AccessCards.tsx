/** A chat's request for a computer, and a chat's access that runs: what each may do, with what takes it away. */
import type { AppClient } from "@omp-app/client";
import type { AccessActivity, AccessAsk, AccessWork } from "@omp-app/contracts";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { clock } from "../../ui/src/clock";
import { longLength } from "../../ui/src/lengths";
import {
  type FolderPoint,
  folderName,
  JOB_LENGTHS,
  lengthChoices,
  pointsOf,
} from "../../ui/src/panels/access/points";
import { timeLeft } from "../../ui/src/panels/access/time";
import { useWaitProbe } from "../../ui/src/perf/waits";
import type { Outcome } from "./accessKeys";
import { type Scope, signedParts } from "./accessScope";
import { useChoices } from "./choices";
import { Icon } from "./chrome";
import { Button, kit } from "./dashboard/kit";
import { DEVICE_NAME } from "./deviceName";
import { colors } from "./theme";

/** Characters that reorder the text around them or break its line: shown, they could hide a part of what is asked for. */
const plain = (text: string): string =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: removing control characters is the point
  text.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, " ");

/** A tap this soon after a card came or changed by itself was meant for what stood there before. */
const SETTLED_MS = 500;

function Card({ color, children }: { color: string; children: ReactNode }) {
  return <View style={[kit.card, styles.card, { borderLeftColor: color }]}>{children}</View>;
}

/** What a chat asks for, where it cannot be allowed. */
export function RequestSummary({
  ask,
  hint,
  onDeny,
}: {
  ask: AccessAsk;
  /** Where it can. */
  hint: string;
  onDeny: () => void;
}) {
  return (
    <Card color={colors.warning}>
      <Text style={kit.text}>“{plain(ask.chat)}”</Text>
      <Text style={kit.muted}>{plain(ask.why)}</Text>
      <Text style={kit.note}>• Run commands for {longLength(ask.minutes * 60_000)}</Text>
      {ask.folders.map(({ path, write }) => (
        <Text key={path} style={kit.note}>
          • {write ? "Read and change" : "Read"} {plain(path)}
        </Text>
      ))}
      {ask.sudoMinutes === null ? null : (
        <Text style={kit.note}>
          • Administrator rights (sudo) for {longLength(ask.sudoMinutes * 60_000)}
        </Text>
      )}
      <Text style={kit.note}>{hint}</Text>
      <View style={kit.row}>
        <Button label="Deny" accessibilityLabel={`Deny “${plain(ask.chat)}”`} onPress={onDeny} />
      </View>
    </Card>
  );
}

/** One point: what it allows, whether it is selected (null: it belongs to every access), and its choice. */
function Point({
  says,
  path,
  on,
  onSwitch,
  children,
}: {
  says: string;
  path?: string;
  on: boolean | null;
  onSwitch?: () => void;
  children?: ReactNode;
}) {
  const words = path === undefined ? says : `${says} ${plain(path)}`;
  return (
    <View style={styles.point}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={words}
        accessibilityState={{ checked: on ?? true, disabled: on === null }}
        disabled={on === null || onSwitch === undefined}
        onPress={onSwitch}
        style={[kit.row, kit.grow, styles.says]}
      >
        <Icon
          name={(on ?? true) ? "checkmark.square.fill" : "square"}
          size={20}
          color={on === true ? colors.accent : colors.muted}
        />
        <View style={kit.grow}>
          <Text style={kit.text}>{says}</Text>
          {path === undefined ? null : <Text style={styles.path}>{plain(path)}</Text>}
        </View>
      </Pressable>
      {children}
    </View>
  );
}

/** The choice at the end of a point: its value, which opens the others. */
function Pick<Value>({
  label,
  value,
  choices,
  disabled,
  onPick,
}: {
  label: string;
  value: Value;
  choices: readonly { readonly value: Value; readonly label: string }[];
  disabled: boolean;
  onPick: (value: Value) => void;
}) {
  const { open, sheet } = useChoices({ title: label, choices, chosen: value, onPick });
  const shown = choices.find((each) => each.value === value)?.label ?? "";
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${shown}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        hitSlop={4}
        onPress={open}
        style={({ pressed }) => [styles.pick, (pressed || disabled) && styles.dim]}
      >
        <Text style={styles.picked}>{shown}</Text>
        <Icon name="chevron.down" size={10} color={colors.muted} />
      </Pressable>
      {sheet}
    </>
  );
}

const FOLDER_CHOICES = [
  { value: false, label: "Read" },
  { value: true, label: "Change" },
] as const;

/**
 * A chat's request on a device that can allow it: each point can be left out or made smaller, and Allow asks for Face ID
 * once for all that is selected. What the chat has there already, and what it can use through others, is shown beside it
 * and comes with it. Sudo is shown and cannot be selected.
 */
export function RequestCard({
  client,
  ask,
  scope,
  onAllow,
  onDeny,
}: {
  client: AppClient;
  ask: AccessAsk;
  /** What allowing it comes to beside its own points. */
  scope: Scope;
  /** Calls `sending` once the person was recognized and the computer is waited for. */
  onAllow: (parts: ReturnType<typeof signedParts>, sending: () => void) => Promise<Outcome>;
  onDeny: () => void;
}) {
  const [points, setPoints] = useState(() => pointsOf(ask));
  const [step, setStep] = useState<"ready" | "asking" | "sending">("ready");
  const [problem, setProblem] = useState<string | null>(null);
  useWaitProbe(client, "agent access: allowing a request", step === "sending", "access");
  const busy = step !== "ready";
  const setFolder = (path: string, next: Partial<FolderPoint>): void =>
    setPoints((was) => ({
      ...was,
      folders: was.folders.map((each) => (each.path === path ? { ...each, ...next } : each)),
    }));
  const { kept, shared, others, least } = scope;
  const cameAt = useRef(0);
  const beside = JSON.stringify([kept, shared, others]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what stands beside the points changed by itself
  useEffect(() => {
    cameAt.current = Date.now();
  }, [beside]);
  const allow = async (): Promise<void> => {
    if (Date.now() - cameAt.current < SETTLED_MS) return;
    setStep("asking");
    setProblem(null);
    const came = await onAllow(signedParts(points, scope), () => setStep("sending"));
    // Once allowed, the card goes as the server hears of the access; until then it stays as it is.
    if (came === "done") return;
    setStep("ready");
    setProblem(came === "canceled" ? null : came.problem);
  };
  const own = [...kept, ...points.folders.filter((each) => each.on)];
  const minutes = Math.max(points.minutes, least);
  return (
    <Card color={colors.warning}>
      <Text style={kit.text}>
        “{plain(ask.chat)}” requests access to {ask.alias}
      </Text>
      <Text style={kit.muted}>{plain(ask.why)}</Text>
      <View>
        <Point says="Run commands as the agent account" on={null}>
          <Pick
            label="Time"
            value={minutes}
            choices={lengthChoices(
              [...JOB_LENGTHS.filter((each) => each >= least), minutes],
              Math.max(ask.minutes, least),
            )}
            disabled={busy}
            onPick={(next) => setPoints((was) => ({ ...was, minutes: next }))}
          />
        </Point>
        {kept.map(({ path, write }) => (
          <Point
            key={`kept ${path}`}
            says={`${write ? "Read and change" : "Read"} (already allowed)`}
            path={path}
            on={null}
          />
        ))}
        {points.folders.map(({ path, on: selected, write, mayWrite }) => (
          <Point
            key={path}
            says={write ? "Read and change" : "Read"}
            path={path}
            on={selected}
            {...(busy ? {} : { onSwitch: () => setFolder(path, { on: !selected }) })}
          >
            {mayWrite ? (
              <Pick
                label={`Access to ${plain(path)}`}
                value={write}
                choices={FOLDER_CHOICES}
                disabled={busy || !selected}
                onPick={(next) => setFolder(path, { write: next })}
              />
            ) : null}
          </Point>
        ))}
        {ask.sudoMinutes === null ? null : (
          <View style={styles.point}>
            <Text style={[kit.muted, kit.grow]}>
              Administrator rights (sudo) can be allowed only on {ask.alias}.
            </Text>
          </View>
        )}
      </View>
      {shared.length === 0 ? null : (
        <Text style={kit.note}>
          It can also use what agents already use on {ask.alias}:{" "}
          {shared
            .map(({ path, write }) => `${plain(path)}${write ? "" : " (read only)"}`)
            .join(", ")}
          .
        </Text>
      )}
      {others.length === 0 ? null : (
        <Text style={kit.note}>
          Other chats with access{own.length === 0 ? "" : ", which can use the same folders"}:{" "}
          {others.map((each) => `“${plain(each)}”`).join(", ")}.
        </Text>
      )}
      {own.some(({ write }) => write) ? (
        <Text style={kit.note}>
          Changed files can include ones that run later, such as a project's scripts or Git hooks.
        </Text>
      ) : null}
      {problem === null ? null : (
        <Text style={kit.problem} accessibilityLiveRegion="polite">
          {problem}
        </Text>
      )}
      <View style={[kit.row, styles.ends]}>
        <Button
          label="Deny"
          accessibilityLabel={`Deny “${plain(ask.chat)}”`}
          disabled={busy}
          onPress={onDeny}
        />
        <Button
          label={
            step === "sending"
              ? "Allowing…"
              : DEVICE_NAME === "iPad"
                ? "Allow"
                : "Allow with Face ID"
          }
          accessibilityLabel={`Allow “${plain(ask.chat)}”`}
          primary
          disabled={busy}
          onPress={() => void allow()}
        />
      </View>
    </Card>
  );
}

/** How many of a job's last runs its card shows. */
const SHOWN = 3;

/** A chat's access: what it may do, how long still, its last commands, and its end. */
export function JobCard({
  job,
  runs,
  onOpenChat,
  onEnd,
}: {
  job: AccessWork["jobs"][number];
  /** The runs on its computer, newest first. */
  runs: readonly AccessActivity[];
  onOpenChat: () => void;
  onEnd: () => void;
}) {
  const mine = runs.filter(({ threadId }) => threadId === job.threadId);
  const shown = [
    ...mine.filter(({ record }) => record.endedAt === null),
    ...mine.filter(({ record }) => record.endedAt !== null),
  ].slice(0, SHOWN);
  const may = [
    `Commands, ${timeLeft(job.until)}`,
    ...job.folders.map(
      (folder) => `${plain(folderName(folder))}${folder.write ? "" : " (read only)"}`,
    ),
    ...(job.sudoUntil === null ? [] : [`sudo, ${timeLeft(job.sudoUntil)}`]),
  ];
  return (
    <Card color={colors.accent}>
      <Text style={kit.text}>“{plain(job.chat)}”</Text>
      <Text style={kit.muted}>{may.join(" · ")}</Text>
      {shown.map(({ record }) => (
        <Text key={record.seq} style={styles.run} numberOfLines={1}>
          {record.endedAt === null ? "Now" : clock(record.startedAt)} {plain(record.command)}
        </Text>
      ))}
      <View style={kit.row}>
        <Button
          label="End access"
          accessibilityLabel={`End the access of “${plain(job.chat)}”`}
          onPress={onEnd}
        />
        <Button
          label="Open chat"
          accessibilityLabel={`Open “${plain(job.chat)}”`}
          onPress={onOpenChat}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { borderLeftWidth: 4 },
  run: { color: colors.muted, fontSize: 12, fontFamily: "Menlo" },
  point: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    paddingVertical: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  says: { gap: 10 },
  path: { color: colors.muted, fontSize: 13, fontFamily: "Menlo" },
  pick: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.border,
  },
  picked: { color: colors.text, fontSize: 14 },
  dim: { opacity: 0.55 },
  ends: { justifyContent: "space-between" },
});
