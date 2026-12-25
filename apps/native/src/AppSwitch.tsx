/**
 * iOS's switch as this app shows it: in the app's accent while it is on (left to itself it is iOS's green, and both stood
 * on one page), and in the middle of its row (React Native puts it at the row's top).
 */
import { StyleSheet, Switch, type SwitchProps } from "react-native";
import { colors } from "./theme";

export function AppSwitch({ style, ...rest }: SwitchProps) {
  return <Switch trackColor={{ true: colors.accent }} style={[styles.middle, style]} {...rest} />;
}

const styles = StyleSheet.create({ middle: { alignSelf: "center" } });
