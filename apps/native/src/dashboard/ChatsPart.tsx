/**
 * Every chat running now (`apps/ui/src/dashboard/ChatsSection.tsx`): what it does, the model it answers with, its part
 * of its provider's 5-hour window and what it spent there; Pause or Continue it (as `/pause` does: the chat is opened
 * for the call and let go after), or Open it.
 */
import type { AppClient } from "@omp-app/client";
import type { FolderPath, RunningChat, ThreadId } from "@omp-app/contracts";
import { Text, View } from "react-native";
import { useHoldChats } from "../../../ui/src/chat/holdChats";
import { useModels, useShares } from "../../../ui/src/dashboard/chatsUsage";
import { useChatHold } from "../../../ui/src/dashboard/useChatHold";
import { partWords, spendWords } from "../../../ui/src/panels/usage/usage-words";
import { Button, Dot, kit, STATE_COLOR } from "./kit";

/**
 * One button over several running chats, all of them or a provider's: it pauses them, or resumes them once all are
 * paused, and offers Undo.
 */
export function HoldChats({
  client,
  chats,
  provider,
}: {
  client: AppClient;
  chats: readonly RunningChat[];
  /** Whose chats they are; none for every chat. */
  provider?: string;
}) {
  const { next, busy, problem, press } = useHoldChats(client, chats);
  const verb = next === "pause" ? "Pause" : "Resume";
  return (
    <>
      <Button
        label={`${verb} ${provider === undefined ? "all" : "chats"}`}
        {...(provider === undefined ? {} : { accessibilityLabel: `${verb} chats on ${provider}` })}
        disabled={busy}
        onPress={press}
      />
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
    </>
  );
}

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
  const { now, hold, problem } = useChatHold(client);

  return (
    <View style={kit.part}>
      {running.length === 0 ? (
        <Text style={kit.muted}>No chats are running.</Text>
      ) : (
        <View style={[kit.row, kit.wrap]}>
          <Text style={[kit.text, kit.grow]}>
            {running.length} running {running.length === 1 ? "chat" : "chats"}
          </Text>
          <HoldChats client={client} chats={running} />
        </View>
      )}
      {running.map((chat) => {
        const model = models.get(chat.threadId);
        const window =
          model === undefined
            ? undefined
            : shares?.providers.find((each) => each.providerId === model.provider);
        const part = window?.chats.find((each) => each.threadId === chat.threadId);
        const name = chat.title ?? "New chat";
        const { state, words: does } = now(chat);
        const words = `${does}${model === undefined ? "" : ` · ${model.name}`}${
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
