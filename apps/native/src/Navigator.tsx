/**
 * The paired app: the chat list, and a chat pushed over it (iOS's own navigation: the edge swipe goes back). A strip
 * under the bar says when the link is not open.
 */
import type { AppClient, ConnectionState } from "@omp-app/client";
import type { ThreadId } from "@omp-app/contracts";
import { DarkTheme, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ChatListScreen } from "./ChatListScreen";
import { colors } from "./theme";
import { useChatList } from "./useChatList";

type Screens = {
  Chats: undefined;
  Chat: { readonly id: ThreadId; readonly title: string };
};

const Stack = createNativeStackNavigator<Screens>();

const theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: colors.background,
    card: colors.background,
    text: colors.text,
    border: colors.border,
    primary: colors.accent,
  },
};

const STATE_WORDS: Record<Exclude<ConnectionState, "open">, string> = {
  connecting: "Connecting…",
  reconnecting: "Reconnecting…",
  closed: "Not connected",
};

export function Navigator({
  client,
  state,
  problem,
  onForget,
}: {
  client: AppClient;
  state: ConnectionState;
  problem: string | null;
  onForget: () => void;
}) {
  const list = useChatList(client);
  return (
    <View style={styles.app}>
      {state === "open" ? null : (
        <Text style={styles.strip} accessibilityLiveRegion="polite">
          {STATE_WORDS[state]}
          {problem === null ? "" : ` ${problem}`}
        </Text>
      )}
      <NavigationContainer theme={theme}>
        <Stack.Navigator>
          <Stack.Screen
            name="Chats"
            options={{
              headerLargeTitle: true,
              headerRight: () => (
                <Pressable accessibilityRole="button" onPress={onForget} hitSlop={10}>
                  <Text style={styles.headerAction}>Server</Text>
                </Pressable>
              ),
            }}
          >
            {({ navigation }) => (
              <ChatListScreen
                list={list}
                onOpen={(row) => navigation.push("Chat", { id: row.id, title: row.title })}
              />
            )}
          </Stack.Screen>
          <Stack.Screen
            name="Chat"
            options={({ route }) => ({ title: route.params.title, headerBackTitle: "Chats" })}
          >
            {() => (
              <View style={styles.placeholder}>
                <Text style={styles.placeholderText}>The chat's messages come in M3.</Text>
              </View>
            )}
          </Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>
    </View>
  );
}

const styles = StyleSheet.create({
  app: { flex: 1, backgroundColor: colors.background },
  strip: {
    color: colors.text,
    backgroundColor: colors.surface,
    fontSize: 13,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  headerAction: { color: colors.accent, fontSize: 17 },
  placeholder: { flex: 1, alignItems: "center", justifyContent: "center" },
  placeholderText: { color: colors.muted, fontSize: 15 },
});
