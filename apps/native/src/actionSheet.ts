/** iOS's sheet of choices in the app's accent: left to itself it writes them in the system's blue. */
import { ActionSheetIOS, type ActionSheetIOSOptions } from "react-native";
import { colors } from "./theme";

export function showSheet(options: ActionSheetIOSOptions, picked: (index: number) => void): void {
  ActionSheetIOS.showActionSheetWithOptions({ tintColor: colors.accent, ...options }, picked);
}
