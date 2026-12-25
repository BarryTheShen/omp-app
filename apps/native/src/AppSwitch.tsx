/**
 * iOS's switch as this app shows it: in the app's accent while it is on (left to itself it is iOS's green, and both stood
 * on one page), in the middle of its row (React Native puts it at the row's top), and as pressed from the press on
 * (`useAtPress`: `onValueChange` gives its promise back, so a refused press goes back).
 */
import { StyleSheet, Switch, type SwitchProps } from "react-native";
import { useAtPress } from "../../ui/src/useAtPress";
import { colors } from "./theme";

export function AppSwitch({
  style,
  value,
  onValueChange,
  ...rest
}: Omit<SwitchProps, "value" | "onValueChange"> & {
  value: boolean;
  onValueChange?: (value: boolean) => unknown;
}) {
  const [shown, press] = useAtPress(value, onValueChange);
  return (
    <Switch
      trackColor={{ true: colors.accent }}
      style={[styles.middle, style]}
      value={shown}
      onValueChange={press}
      {...rest}
    />
  );
}

const styles = StyleSheet.create({ middle: { alignSelf: "center" } });
