/**
 * omp's questions that stop a chat until you answer, in every chat, each chat's under its name (as the web app's
 * dashboard, `apps/ui/src/dashboard/QuestionsSection.tsx`): answered here, a question leaves once omp has its answer;
 * Open chat goes to the chat. Its file links open its own folder's files.
 */
import type { AppClient } from "@omp-app/client";
import {
  ChatSessionPort,
  type FolderPath,
  type ThreadId,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import { isOmpQuestion } from "@omp-app/contracts/chat-host";
import { Text, View } from "react-native";
import { folderName, useOpenQuestions } from "../../../ui/src/dashboard/openQuestions";
import { LinkPlace } from "../links";
import { QuestionCard } from "../Questions";
import { Button, Heading, kit } from "./kit";

export function QuestionsPart({
  client,
  onOpenChat,
  onOpenFile,
}: {
  client: AppClient;
  onOpenChat: (threadId: ThreadId, folder: FolderPath | null) => void;
  onOpenFile: (folder: FolderPath, path: WorkspaceRelativePath) => void;
}) {
  const { chats, problem } = useOpenQuestions(client);
  return (
    <View style={kit.part}>
      {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
      {chats === null ? (
        problem === null ? (
          <Text style={kit.muted}>Reading the questions…</Text>
        ) : null
      ) : chats.length === 0 ? (
        <Text style={kit.muted}>
          No chat is stopped waiting for you. When omp stops a chat to ask you, the question shows
          here and above the chat's message box.
        </Text>
      ) : (
        chats.map((chat) => {
          const name = chat.title ?? "A new chat";
          const where = folderName(chat.folder);
          return (
            <View
              key={chat.threadId}
              accessibilityLabel={`Questions from ${name}`}
              style={{ gap: 8 }}
            >
              <Heading
                right={
                  <Button
                    label="Open chat"
                    onPress={() => onOpenChat(chat.threadId, chat.folder)}
                  />
                }
              >
                {name}
                {where === null ? "" : <Text style={kit.note}>{`  in ${where}`}</Text>}
              </Heading>
              <LinkPlace client={client} folder={chat.folder} onOpenFile={onOpenFile}>
                {chat.requests.filter(isOmpQuestion).map((request) => (
                  <QuestionCard
                    key={request.id}
                    client={client}
                    chat={chat.threadId}
                    request={request}
                    onAnswer={async (id, answer) => {
                      await client
                        .port(ChatSessionPort)
                        .answer({ threadId: chat.threadId, id, answer });
                    }}
                  />
                ))}
              </LinkPlace>
            </View>
          );
        })
      )}
    </View>
  );
}
