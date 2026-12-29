/**
 * "Go on in …" from a chat's menu: what goes along to the new chat is asked, and the summary waited for, as in the web
 * app's dialog (`apps/ui/src/goOn/GoOnDialog.tsx`).
 */
import type { AppClient } from "@omp-app/client";
import type { ThreadId } from "@omp-app/contracts";
import { useRef } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, View } from "react-native";
import { GO_ON, goOn, stays, useGoingOn } from "../../ui/src/goOn/goOn";
import { AppSwitch } from "./AppSwitch";
import { kit } from "./dashboard/kit";
import { Sheet, SheetHead } from "./Sheet";
import { colors } from "./theme";

export function GoOnSheet({
  client,
  onOpen,
}: {
  client: AppClient;
  /** Shows the new chat. */
  onOpen: (chat: ThreadId) => void;
}) {
  const now = useGoingOn(client);
  const on = goOn(client);
  // It keeps its words while it slides away.
  const last = useRef(now);
  if (now !== null) last.current = now;
  const shown = now ?? last.current;
  if (shown === null) return null;
  const { to, title, look, takes, press, problem } = shown;
  const writing = press !== null;
  const left = look === null ? null : stays(look);
  const hide = () => on.hide();
  // iOS shows no sheet over another one, and this one, shown for nobody to see, could not be opened again either.
  const failedLater = (why: string) => {
    Alert.alert(GO_ON.title(to.name), GO_ON.failed(title, why));
    return true;
  };
  return (
    <Sheet visible={now !== null} onClose={hide}>
      <SheetHead
        title={GO_ON.title(to.name)}
        left={
          writing
            ? { label: GO_ON.stop, onPress: () => void on.stop() }
            : { label: "Cancel", onPress: hide }
        }
        right={
          writing
            ? { label: GO_ON.hide, onPress: hide }
            : {
                label: GO_ON.go,
                disabled: look === null,
                onPress: () => void on.begin(onOpen, failedLater),
              }
        }
      />
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={kit.muted}>{GO_ON.what(to.name, title)}</Text>
        {writing ? (
          <View style={styles.writing}>
            <View style={kit.row}>
              <ActivityIndicator color={colors.muted} />
              <Text style={kit.text}>{GO_ON.writing}</Text>
            </View>
            <Text style={kit.muted}>{GO_ON.long}</Text>
          </View>
        ) : look === null ? null : (
          (["threads", "messages"] as const).map((what) =>
            look[what] === 0 ? null : (
              <View key={what} style={[kit.row, styles.choice]}>
                <Text style={[kit.text, kit.grow]}>{GO_ON[what](look[what])}</Text>
                <AppSwitch
                  accessibilityLabel={GO_ON[what](look[what])}
                  value={takes[what]}
                  onValueChange={(along) => on.take(what, along)}
                />
              </View>
            ),
          )
        )}
        {writing || left === null ? null : <Text style={kit.muted}>{left}</Text>}
        {problem === null ? null : <Text style={kit.problem}>{problem}</Text>}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: 14, padding: 16 },
  writing: { gap: 6 },
  choice: { minHeight: 44 },
});
