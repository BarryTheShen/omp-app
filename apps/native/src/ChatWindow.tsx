/**
 * One open chat in its place among the others (`chatPanes.ts`): its screen, which comes to the front as it is touched.
 * A chat that does not fit now stays as it is, off the screen at the width it had: its place, its box and its reply go
 * on, and it is there again with the room. On a phone it is the one chat, over the whole screen.
 */
import { memo, type ReactNode, useCallback, useMemo, useRef } from "react";
import { StyleSheet } from "react-native";
import { ChatScreen, type ChatScreenProps } from "./ChatScreen";
import { KeyboardArea } from "./KeyboardArea";
import { CHAT_MIN } from "./layout";
import { type PanePlace, PanePlaceContext } from "./panePlace";

/** Far enough to the left that no window shows it. */
const OFF_SCREEN = -10_000;

export interface ChatWindowProps extends Omit<ChatScreenProps, "away"> {
  /** Where it stands, from the left of the chats' room, and from the window's; null while it does not fit. */
  readonly left: number | null;
  readonly windowLeft: number;
  readonly onTouch: (key: string) => void;
}

export const ChatWindow = memo(function ChatWindow({
  left,
  windowLeft,
  onTouch,
  ...screen
}: ChatWindowProps): ReactNode {
  const { paneKey, wide } = screen;
  const shown = left !== null;
  const lastWidth = useRef(shown ? screen.width : CHAT_MIN);
  if (shown) lastWidth.current = screen.width;
  const width = lastWidth.current;
  const touched = useCallback(() => onTouch(paneKey), [onTouch, paneKey]);
  const place = useMemo(
    (): PanePlace | null => (wide ? { left: windowLeft, width } : null),
    [wide, windowLeft, width],
  );
  return (
    <KeyboardArea
      name={paneKey}
      alone={!wide}
      onTouch={touched}
      hidden={!shown}
      // In a wide window it is told its width: a screen of the navigator hears its own from iOS only after the app has
      // drawn, and what is inside stood for that long at the width before.
      style={
        shown && !wide
          ? StyleSheet.absoluteFill
          : [styles.window, { left: left ?? OFF_SCREEN, width }]
      }
    >
      <PanePlaceContext.Provider value={place}>
        <ChatScreen {...screen} width={width} away={!shown} />
      </PanePlaceContext.Provider>
    </KeyboardArea>
  );
});

const styles = StyleSheet.create({
  window: { position: "absolute", top: 0, bottom: 0, overflow: "hidden" },
});
