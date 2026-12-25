/**
 * What floats over a chat that is alone in its window: ☰ (the chats), the chat's name (its menu), Details and ✎ (a new
 * chat), over a frosted fade that keeps the clock readable. Drawn again only for what it shows, not for each piece of a
 * reply.
 */
import type { AppClient } from "@omp-app/client";
import { type ComponentProps, memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Glass, Icon, RoundButton, TopFade } from "./chrome";
import { colors } from "./theme";
import { TourTarget, tourName } from "./tours/targets";
import { useViewJumps } from "./viewJumps";

export const ChatTop = memo(function ChatTop({
  client,
  title,
  status,
  reconnecting,
  front,
  wide,
  listButton,
  badge,
  onChats,
  onName,
  onDetails,
  onNew,
}: {
  client: AppClient;
  title: string;
  /** How the link to the server is, when it is not open: shown in place of the name. */
  status: string | null;
  /** A tap on the name tries the link again at once, and the name says so. */
  reconnecting: boolean;
  front: boolean;
  wide: boolean;
  listButton: boolean;
  /** What waits in this chat's Workbench (`litOf`). */
  badge: ComponentProps<typeof RoundButton>["badge"];
  onChats: () => void;
  onName: () => void;
  onDetails: () => void;
  onNew: () => void;
}) {
  const insets = useSafeAreaInsets();
  // It holds still while the chat loads; a move is told (`jump`).
  const jumps = useViewJumps(client, "chat-top");
  return (
    <>
      <TopFade height={insets.top + 56} />
      <Animated.View
        ref={jumps.ref}
        onLayout={jumps.onLayout}
        style={[styles.top, { paddingTop: insets.top + 6 }]}
        pointerEvents="box-none"
      >
        {wide && !listButton ? (
          // The list is beside the chat: the name stays in the middle.
          <View style={styles.noButton} />
        ) : (
          <TourTarget name={tourName("chats", front)}>
            <RoundButton
              icon={wide ? "sidebar.left" : "line.3.horizontal"}
              label={wide ? "Show the chat list" : "Chats"}
              onPress={onChats}
            />
          </TourTarget>
        )}
        <TourTarget name={tourName("chat-menu", front)} style={styles.chipPress}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              reconnecting
                ? `${status ?? title}, tap to reconnect now`
                : `${status ?? title}, chat menu`
            }
            onPress={onName}
            style={({ pressed }) => [styles.chipPress, pressed && styles.pressed]}
          >
            <Glass style={styles.chip}>
              <Text
                numberOfLines={1}
                // The bar keeps its height at every text size.
                maxFontSizeMultiplier={1.3}
                style={[styles.chipText, status !== null && styles.chipStatus]}
              >
                {reconnecting ? `${status ?? ""} Tap to retry` : (status ?? title)}
              </Text>
              <Icon
                name={reconnecting ? "arrow.clockwise" : "chevron.down"}
                size={10}
                color={colors.muted}
              />
            </Glass>
          </Pressable>
        </TourTarget>
        <View style={styles.topRight}>
          <TourTarget name={tourName("details", front)}>
            <RoundButton icon="sidebar.right" label="Details" onPress={onDetails} badge={badge} />
          </TourTarget>
          <TourTarget name={tourName("new-chat", front)}>
            <RoundButton icon="square.and.pencil" label="New chat" onPress={onNew} />
          </TourTarget>
        </View>
      </Animated.View>
    </>
  );
});

const styles = StyleSheet.create({
  top: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    gap: 12,
  },
  noButton: { width: 40 },
  chipPress: { flexShrink: 1 },
  topRight: { flexDirection: "row", gap: 8 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 36,
    borderRadius: 18,
    paddingHorizontal: 14,
  },
  chipText: { color: colors.text, fontSize: 15, fontWeight: "600", flexShrink: 1 },
  chipStatus: { color: colors.muted, fontWeight: "400" },
  pressed: { opacity: 0.6 },
});
