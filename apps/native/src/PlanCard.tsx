/**
 * omp proposed a plan and waits while plan mode is on (`docs/using.md`, "Plan mode"; the web app's `PlanCard.tsx`):
 * shown above the chat's message box, as omp's other requests are. The plan's start, Read all for the whole plan in a
 * sheet, Approve (omp's "Approve and keep context": plan mode ends and the run on the plan starts in this chat) and Keep
 * planning (the review closes; plan mode stays on). A read the connection dropped under is read again once it is back.
 */
import * as Haptics from "expo-haptics";
import { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import { lostWithTheLink } from "../../ui/src/chat/openFailure";
import type { PlanProposal } from "../../ui/src/chat/store";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { planName } from "../../ui/src/plan/planName";
import type { NativeChat } from "./chat";
import { useCardCap } from "./keyboard";
import { Md } from "./Rows";
import { colors } from "./theme";

export function PlanCard({ chat, proposal }: { chat: NativeChat; proposal: PlanProposal }) {
  const cap = useCardCap();
  const [plan, setPlan] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const [whole, setWhole] = useState(false);
  const [tries, setTries] = useState(0);
  useWaitProbe(chat.client, "plan: its text", plan === null && problem === null, "chat");
  // biome-ignore lint/correctness/useExhaustiveDependencies: each new try reads the plan again
  useEffect(() => {
    let alive = true;
    let stopWaiting: (() => void) | undefined;
    chat
      .readPlan(proposal.planFilePath)
      .then((file) => {
        if (!alive) return;
        setPlan(file.content);
        setProblem(null);
      })
      .catch((failure: unknown) => {
        if (!alive) return;
        setProblem(
          `Could not read the plan: ${failure instanceof Error ? failure.message : String(failure)}`,
        );
        if (!lostWithTheLink(failure)) return;
        let away = false;
        stopWaiting = chat.client.onConnectionState((event) => {
          if (event.state !== "open") away = true;
          else if (away && alive) setTries((count) => count + 1);
        });
      });
    return () => {
      alive = false;
      stopWaiting?.();
    };
  }, [chat, proposal.planFilePath, tries]);

  const keepPlanning = (): void => chat.store.clearProposal();
  const approve = (): void => {
    setApproving(true);
    setProblem(null);
    chat
      .approvePlan(proposal)
      .then(
        () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
        (failure: unknown) =>
          setProblem(
            `Could not approve it: ${failure instanceof Error ? failure.message : String(failure)}`,
          ),
      )
      .finally(() => setApproving(false));
  };
  const name = planName(proposal.title);
  const foot = (
    <>
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      <View style={styles.buttons}>
        <Pressable
          accessibilityRole="button"
          onPress={keepPlanning}
          style={({ pressed }) => [styles.button, pressed && styles.dim]}
        >
          <Text style={styles.buttonText}>Keep planning</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: plan === null || approving }}
          disabled={plan === null || approving}
          onPress={approve}
          style={({ pressed }) => [
            styles.button,
            styles.primary,
            (pressed || plan === null || approving) && styles.dim,
          ]}
        >
          <Text style={[styles.buttonText, styles.primaryText]}>Approve</Text>
        </Pressable>
      </View>
    </>
  );
  return (
    <Animated.View style={[styles.card, cap]} accessibilityLabel={`Plan: ${name}`}>
      <Text style={styles.heading}>Plan ready for review</Text>
      <Text style={styles.name}>{name}</Text>
      {plan === null ? (
        <Text style={styles.muted}>Reading the plan…</Text>
      ) : (
        <ScrollView
          automaticallyAdjustsScrollIndicatorInsets={false}
          style={styles.start}
          nestedScrollEnabled
        >
          <Md text={plan} />
        </ScrollView>
      )}
      {plan === null ? null : (
        <Pressable accessibilityRole="button" onPress={() => setWhole(true)} hitSlop={8}>
          <Text style={styles.link}>Read all</Text>
        </Pressable>
      )}
      {foot}
      <Modal
        visible={whole}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setWhole(false)}
      >
        <View style={styles.sheet}>
          <View style={styles.sheetHead}>
            <View style={styles.grow}>
              <Text style={styles.heading}>Plan ready for review</Text>
              <Text style={styles.name}>{name}</Text>
            </View>
            <Pressable accessibilityRole="button" onPress={() => setWhole(false)} hitSlop={8}>
              <Text style={styles.link}>Done</Text>
            </Pressable>
          </View>
          <ScrollView
            automaticallyAdjustsScrollIndicatorInsets={false}
            contentContainerStyle={styles.sheetBody}
          >
            <Md text={plan ?? ""} />
          </ScrollView>
          <View style={styles.sheetFoot}>{foot}</View>
        </View>
      </Modal>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 6,
    marginHorizontal: 12,
    marginBottom: 8,
    padding: 12,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  heading: { color: colors.text, fontSize: 15, fontWeight: "600" },
  name: { color: colors.muted, fontSize: 14 },
  muted: { color: colors.muted, fontSize: 14 },
  start: { maxHeight: 180 },
  link: { color: colors.accent, fontSize: 14, fontWeight: "600" },
  problem: { color: colors.danger, fontSize: 13 },
  buttons: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  button: {
    paddingHorizontal: 14,
    minHeight: 36,
    justifyContent: "center",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  primary: { backgroundColor: colors.accent, borderColor: colors.accent },
  dim: { opacity: 0.55 },
  buttonText: { color: colors.text, fontSize: 15, fontWeight: "500" },
  primaryText: { color: colors.onAccent, fontWeight: "600" },
  sheet: { flex: 1, backgroundColor: colors.background },
  sheetHead: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16 },
  grow: { flex: 1 },
  sheetBody: { paddingHorizontal: 16, paddingBottom: 24 },
  sheetFoot: { padding: 16, gap: 6 },
});
