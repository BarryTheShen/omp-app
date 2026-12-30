/** One chat's wake-ups, from its menu. The form of one stands in the same sheet: iOS opens no second one over it. */
import type { AppClient } from "@omp-app/client";
import type { ThreadId } from "@omp-app/contracts";
import { ScrollView, StyleSheet, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useWakeUps } from "../../../ui/src/wakeUps/useWakeUps";
import { WAKE_UPS } from "../../../ui/src/wakeUps/words";
import { kit } from "../dashboard/kit";
import { Sheet, SheetHead } from "../Sheet";
import { ChatWakeUps, formOf, useWakeUpForm, WakeUpForm } from "./WakeUps";

/** The chat a menu asked for. */
export interface WakeUpsFor {
  readonly id: ThreadId;
  readonly title: string;
}

export function WakeUpsSheet({
  client,
  chat,
  onClose,
}: {
  client: AppClient;
  /** Null: shut. */
  chat: WakeUpsFor | null;
  onClose: () => void;
}) {
  return chat === null ? null : <Open client={client} chat={chat} onClose={onClose} />;
}

function Open({
  client,
  chat: { id: chat, title },
  onClose,
}: {
  client: AppClient;
  chat: WakeUpsFor;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { wakeUps, unread } = useWakeUps(client, "chat");
  const its = wakeUps?.filter((each) => each.chat === chat) ?? null;
  const [form, setForm] = useWakeUpForm(chat, its);
  return (
    <Sheet onClose={onClose}>
      {form === null ? (
        <>
          <SheetHead title={WAKE_UPS.title} right={{ label: "Done", onPress: onClose }} />
          <ScrollView
            automaticallyAdjustsScrollIndicatorInsets={false}
            contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + 24 }]}
          >
            <Text style={styles.title} numberOfLines={2}>
              {title}
            </Text>
            <Text style={kit.muted}>{WAKE_UPS.aboutChat}</Text>
            {its === null ? (
              <Text style={unread === null ? kit.muted : kit.problem}>{unread ?? "Reading…"}</Text>
            ) : (
              <ChatWakeUps client={client} its={its} onOpen={(one) => setForm(formOf(one))} />
            )}
          </ScrollView>
        </>
      ) : (
        <WakeUpForm client={client} chat={chat} form={form} onForm={setForm} />
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 12 },
  title: { ...StyleSheet.flatten(kit.text), fontWeight: "600" },
});
