/**
 * Every chat running now (`apps/ui/src/dashboard/ChatsSection.tsx`): what it does, the model it answers with, its part
 * of its provider's 5-hour window and what it spent there; Pause or Continue it (as `/pause` does: the chat is opened
 * for the call and let go after), or Open it.
 */
import type { AppClient } from "@omp-app/client";
import {
  ChatSessionPort,
  type FolderPath,
  type RunningChat,
  type ThreadId,
} from "@omp-app/contracts";
import { useState } from "react";
import { Text, View } from "react-native";
import { useModels, useShares } from "../../../ui/src/dashboard/chatsUsage";
import { problemWords } from "../../../ui/src/dashboard/problems";
import { STATE_WORDS } from "../../../ui/src/dashboard/words";
import { partWords, spendWords } from "../../../ui/src/panels/usage/usage-words";
import { Button, Dot, kit, STATE_COLOR } from "./kit";

const LATER = "The chats' models come with the next server update.";

export function ChatsPart({
  client,
  running,
  onOpenChat,
}: {
  client: AppClient;
  running: readonly RunningChat[];
  onOpenChat: (threadId: ThreadId, folder: FolderPath | null) => void;
}) {
  const models = useModels(client, running);
  const shares = useShares(client);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<ThreadId | null>(null);

  const hold = (threadId: ThreadId, method: "pause" | "resume"): void => {
    const session = client.port(ChatSessionPort);
    setBusy(threadId);
    setProblem(null);
    void (async () => {
      try {
        await session.open({ threadId });
        try {
          await session.request({ threadId, method, params: {} });
        } finally {
          await session.close({ threadId }).catch(() => undefined);
        }
      } catch (failure) {
        setProblem(problemWords(failure, LATER, method === "pause" ? "pause it" : "continue it"));
      } finally {
        setBusy(null);
      }
    })();
  };

  return (
    <View style={kit.part}>
      {running.length === 0 ? <Text style={kit.muted}>No chat is running now.</Text> : null}
      {running.map((chat) => {
        const model = models.get(chat.threadId);
        const window =
          model === undefined
            ? undefined
            : shares?.providers.find((each) => each.providerId === model.provider);
        const part = window?.chats.find((each) => each.threadId === chat.threadId);
        const name = chat.title ?? "New chat";
        const words = `${STATE_WORDS[chat.state]}${model === undefined ? "" : ` · ${model.name}`}${
          part === undefined || model === undefined
            ? ""
            : ` · ${partWords(part.share)} of ${model.provider}'s 5-hour window, ${spendWords(part.cost)}`
        }`;
        return (
          <View key={chat.threadId} style={kit.card}>
            <View style={kit.row}>
              <Dot color={STATE_COLOR[chat.state]} />
              <Text style={[kit.text, kit.grow]} numberOfLines={1}>
                {name}
              </Text>
            </View>
            <Text style={kit.note}>{words}</Text>
            <View style={kit.row}>
              {chat.state === "paused" ? (
                <Button
                  label="Continue"
                  accessibilityLabel={`Continue ${name}`}
                  disabled={busy === chat.threadId}
                  onPress={() => hold(chat.threadId, "resume")}
                />
              ) : (
                <Button
                  label="Pause"
                  accessibilityLabel={`Pause ${name}`}
                  disabled={busy === chat.threadId}
                  onPress={() => hold(chat.threadId, "pause")}
                />
              )}
              <Button
                label="Open"
                accessibilityLabel={`Open ${name}`}
                onPress={() => onOpenChat(chat.threadId, chat.folder)}
              />
            </View>
          </View>
        );
      })}
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </View>
  );
}
