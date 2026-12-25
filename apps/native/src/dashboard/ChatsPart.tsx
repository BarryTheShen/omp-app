/**
 * Every chat running now (`apps/ui/src/dashboard/ChatsSection.tsx`): what it does, the model it answers with, its part
 * of its provider's 5-hour window and what it spent there; Pause or Continue it (as `/pause` does: the chat is opened
 * for the call and let go after), or Open it.
 */
import type { AppClient } from "@omp-app/client";
import type { FolderPath, RunningChat, ThreadId } from "@omp-app/contracts";
import { Text, View } from "react-native";
import { useModels, useShares } from "../../../ui/src/dashboard/chatsUsage";
import { useChatHold } from "../../../ui/src/dashboard/useChatHold";
import { STATE_WORDS } from "../../../ui/src/dashboard/words";
import { partWords, spendWords } from "../../../ui/src/panels/usage/usage-words";
import { Button, Dot, kit, STATE_COLOR } from "./kit";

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
  const { stateOf, hold, problem } = useChatHold(client);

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
        const state = stateOf(chat);
        const words = `${STATE_WORDS[state]}${model === undefined ? "" : ` · ${model.name}`}${
          part === undefined || model === undefined
            ? ""
            : ` · ${partWords(part.share)} of ${model.provider}'s 5-hour window, ${spendWords(part.cost)}`
        }`;
        return (
          <View key={chat.threadId} style={kit.card}>
            <View style={kit.row}>
              <Dot color={STATE_COLOR[state]} />
              <Text style={[kit.text, kit.grow]} numberOfLines={1}>
                {name}
              </Text>
            </View>
            <Text style={kit.note}>{words}</Text>
            <View style={kit.row}>
              {state === "paused" ? (
                <Button
                  label="Continue"
                  accessibilityLabel={`Continue ${name}`}
                  onPress={() => hold(chat.threadId, "working")}
                />
              ) : (
                <Button
                  label="Pause"
                  accessibilityLabel={`Pause ${name}`}
                  onPress={() => hold(chat.threadId, "paused")}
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
