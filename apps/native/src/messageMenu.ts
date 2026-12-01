/**
 * A message's long-press menu, iOS's own action sheet as the ChatGPT and Claude apps use: Copy, and Select Text (the
 * message in a sheet of its own, to pick part of it). A light haptic says the press was taken.
 */
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { ActionSheetIOS } from "react-native";

export function openMessageMenu(text: string, onSelectText: (text: string) => void): void {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  ActionSheetIOS.showActionSheetWithOptions(
    { options: ["Copy", "Select Text", "Cancel"], cancelButtonIndex: 2 },
    (index) => {
      if (index === 0) {
        void Clipboard.setStringAsync(text);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } else if (index === 1) onSelectText(text);
    },
  );
}
