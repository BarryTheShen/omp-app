/**
 * A message's long-press menu, iOS's own action sheet as the ChatGPT and Claude apps use: Copy, Select Text (the
 * message in a sheet of its own, to pick part of it), and on your own message Edit (the chat goes back to just before
 * it, its text in the box), as the omp app's touch-and-hold. A light haptic says the press was taken.
 */
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { ActionSheetIOS } from "react-native";

export function openMessageMenu(
  text: string,
  onSelectText: (text: string) => void,
  onEdit: (() => void) | null = null,
): void {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  const options = [
    {
      label: "Copy",
      act: () => {
        void Clipboard.setStringAsync(text);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      },
    },
    { label: "Select Text", act: () => onSelectText(text) },
    ...(onEdit === null ? [] : [{ label: "Edit", act: onEdit }]),
  ];
  ActionSheetIOS.showActionSheetWithOptions(
    {
      options: [...options.map((option) => option.label), "Cancel"],
      cancelButtonIndex: options.length,
    },
    (index) => options[index]?.act(),
  );
}

/** The LaTeX a tapped formula reports through onLinkPress (the library patch): `latex:<its LaTeX, percent-encoded>`. */
export function formulaLatex(url: string): string | null {
  if (!url.startsWith("latex:")) return null;
  try {
    return decodeURIComponent(url.slice("latex:".length));
  } catch {
    return null;
  }
}

/** A tapped formula, as the web's click on one: its LaTeX shown, and Copy. */
export function openFormulaMenu(latex: string): void {
  void Haptics.selectionAsync();
  ActionSheetIOS.showActionSheetWithOptions(
    { title: "LaTeX", message: latex, options: ["Copy", "Cancel"], cancelButtonIndex: 1 },
    (index) => {
      if (index !== 0) return;
      void Clipboard.setStringAsync(latex);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    },
  );
}
