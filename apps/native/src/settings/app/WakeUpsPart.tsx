/**
 * Settings → App → Wake-ups, as the web app's (`WakeUpsSection.tsx`): the times at which chats get to work by themselves,
 * under the chat each is for.
 */
import type { AppClient } from "@omp-app/client";
import type { ThreadId, WakeUp } from "@omp-app/contracts";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { hasWakeUps, useWakeUps } from "../../../../ui/src/wakeUps/useWakeUps";
import { byChat, WAKE_UPS } from "../../../../ui/src/wakeUps/words";
import { kit } from "../../dashboard/kit";
import { Sheet } from "../../Sheet";
import { Section } from "../../UsageTab";
import { ChatWakeUps, formOf, useWakeUpForm, WakeUpForm } from "../../wakeUps/WakeUps";

export function WakeUpsPart({ client }: { client: AppClient }) {
  const { wakeUps, unread } = useWakeUps(client, "settings");
  const words = !hasWakeUps(client)
    ? "This server is older than wake-ups: update it, and they stand here."
    : wakeUps === null
      ? unread === null
        ? "Reading…"
        : null
      : wakeUps.length === 0
        ? WAKE_UPS.none
        : null;
  return (
    <Section title={WAKE_UPS.title}>
      <Text style={kit.muted}>{WAKE_UPS.aboutAll}</Text>
      {words === null ? null : <Text style={kit.muted}>{words}</Text>}
      {byChat(wakeUps ?? []).map(({ chat, title, its }) => (
        <OfChat key={chat} client={client} chat={chat} title={title} its={its} />
      ))}
      {unread === null ? null : <Text style={kit.problem}>{unread}</Text>}
    </Section>
  );
}

function OfChat({
  client,
  chat,
  title,
  its,
}: {
  client: AppClient;
  chat: ThreadId;
  title: string;
  its: readonly WakeUp[];
}) {
  const [form, setForm] = useWakeUpForm(chat, its);
  /** What was typed is kept when the sheet is pulled down; the sheet itself opens at a press alone. */
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.chat}>
      <Text style={styles.title} accessibilityRole="header" numberOfLines={2}>
        {title}
      </Text>
      <ChatWakeUps
        client={client}
        its={its}
        onOpen={(one) => {
          if (form === null || form.of !== (one?.id ?? null)) setForm(formOf(one));
          setOpen(true);
        }}
      />
      {open && form !== null ? (
        <Sheet onClose={() => setOpen(false)}>
          <WakeUpForm
            client={client}
            chat={chat}
            form={form}
            onForm={(next) => {
              setForm(next);
              setOpen(next !== null);
            }}
          />
        </Sheet>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  chat: { gap: 10, paddingTop: 10 },
  title: { ...StyleSheet.flatten(kit.text), fontWeight: "600" },
});
