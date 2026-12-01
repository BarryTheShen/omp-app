/**
 * The paired app: the chat list, and a chat pushed over it (iOS's own navigation: the edge swipe goes back). A strip
 * under the bar says when the link is not open.
 */
import type { AppClient, ConnectionState } from "@omp-app/client";
import { DarkTheme, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ChatListScreen } from "./ChatListScreen";
import { ChatScreen } from "./ChatScreen";
import type { ChatTarget } from "./chat";
import { colors } from "./theme";
import { useChatList } from "./useChatList";

type Screens = {
  Chats: undefined;
  Chat: { readonly target: ChatTarget; readonly title: string };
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
            options={({ navigation }) => ({
              headerLargeTitle: true,
              headerLeft: () => (
                <Pressable accessibilityRole="button" onPress={onForget} hitSlop={10}>
                  <Text style={styles.headerAction}>Server</Text>
                </Pressable>
              ),
              headerRight: () => {
                const folder = list.folder;
                return folder === null ? null : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="New chat"
                    hitSlop={10}
                    onPress={() =>
                      navigation.push("Chat", {
                        target: { kind: "new", folder },
                        title: "New chat",
                      })
                    }
                  >
                    <Text style={styles.headerAction}>New</Text>
                  </Pressable>
                );
              },
            })}
          >
            {({ navigation }) => (
              <ChatListScreen
                list={list}
                onOpen={(row) =>
                  navigation.push("Chat", {
                    target: { kind: "existing", threadId: row.id },
                    title: row.title,
                  })
                }
              />
            )}
          </Stack.Screen>
          <Stack.Screen
            name="Chat"
            options={({ route }) => ({ title: route.params.title, headerBackTitle: "Chats" })}
          >
            {({ route }) => <ChatScreen client={client} target={route.params.target} />}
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
});
