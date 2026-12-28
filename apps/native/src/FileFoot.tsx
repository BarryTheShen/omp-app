import { StyleSheet, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors } from "./theme";

/** The line under a table or an archive: how much of it there is. It stands over the screen's home bar. */
export function FileFoot({ children }: { children: string }) {
  const { bottom } = useSafeAreaInsets();
  return <Text style={[styles.foot, { paddingBottom: 8 + bottom }]}>{children}</Text>;
}

const styles = StyleSheet.create({
  foot: {
    color: colors.muted,
    fontSize: 12,
    paddingHorizontal: 12,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
});
