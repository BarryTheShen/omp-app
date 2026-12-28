/**
 * What the chats ask that the person has to do something for first (run, test, sign in, plug in), in a list of its own:
 * a round of questions leaves them out, as they cannot be answered on the way. A tap opens one on the same screen, the
 * others after it. The switch on top asks them in the round too. Every chat's from the dashboard, one chat's from there.
 */
import type { AppClient } from "@omp-app/client";
import type { ThreadId } from "@omp-app/contracts";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import type { ThreadItem } from "../../ui/src/panels/workbench/round";
import { sinceText } from "../../ui/src/panels/workbench/threads";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { AppSwitch } from "./AppSwitch";
import { useWaitingOf } from "./chatAsks";
import { Icon } from "./chrome";
import { colors } from "./theme";
import { setToDoAsked, useToDoAsked } from "./toDoAsked";
import { useToTop } from "./toTop";

export function ToDoScreen({
  client,
  chat,
  onOpen,
}: {
  client: AppClient;
  /** Only this chat's; absent: every chat's. */
  chat?: ThreadId | undefined;
  /** One of them, by its key (`threadKey`). */
  onOpen: (key: string) => void;
}) {
  const waiting = useWaitingOf(client, chat);
  const atTop = useToTop();
  const asked = useToDoAsked();
  useWaitProbe(client, "questions: to do yourself", waiting === null, "questions");
  return (
    <FlatList
      scrollsToTop={atTop}
      data={waiting?.toDo ?? []}
      keyExtractor={({ key }) => key}
      style={styles.screen}
      contentContainerStyle={styles.list}
      ListHeaderComponent={
        <View style={styles.also}>
          <View style={styles.alsoWords}>
            <Text style={styles.alsoTitle}>Ask these one at a time too</Text>
            <Text style={styles.small}>They come after the other questions.</Text>
          </View>
          <AppSwitch
            accessibilityLabel="Ask these one at a time too"
            value={asked}
            onValueChange={setToDoAsked}
          />
        </View>
      }
      ListEmptyComponent={
        <Text style={styles.empty}>
          {waiting === null ? "Reading…" : "Nothing here needs your hands."}
        </Text>
      }
      renderItem={({ item }) => <Row item={item} onOpen={onOpen} />}
    />
  );
}

function Row({ item, onOpen }: { item: ThreadItem; onOpen: (key: string) => void }) {
  const { question, chatTitle, title, askedAt } = item.asked;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={question.question}
      onPress={() => onOpen(item.key)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.words}>
        <Text style={styles.question} numberOfLines={3}>
          {question.question}
        </Text>
        <Text style={styles.small} numberOfLines={1}>
          {[sinceText(askedAt), ...(chatTitle === null ? [] : [chatTitle]), title].join(" · ")}
        </Text>
      </View>
      <Icon name="chevron.right" size={12} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { width: "100%", maxWidth: 640, alignSelf: "center", padding: 16, gap: 10 },
  also: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 60,
    paddingBottom: 6,
  },
  alsoWords: { flex: 1, gap: 2 },
  alsoTitle: { color: colors.text, fontSize: 16 },
  small: { color: colors.muted, fontSize: 14 },
  empty: { color: colors.muted, fontSize: 16, textAlign: "center", paddingVertical: 32 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 64,
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderRadius: 16,
    backgroundColor: colors.surface,
  },
  words: { flex: 1, gap: 4 },
  question: { color: colors.text, fontSize: 17, lineHeight: 23, fontWeight: "500" },
  pressed: { opacity: 0.5 },
});
