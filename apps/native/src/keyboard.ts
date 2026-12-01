import { useEffect, useState } from "react";
import { Keyboard } from "react-native";

/** Whether the keyboard is up (then it covers the home indicator, and a box at the bottom needs no room for it). */
export function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardWillShow", () => setUp(true));
    const hidden = Keyboard.addListener("keyboardWillHide", () => setUp(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return up;
}
