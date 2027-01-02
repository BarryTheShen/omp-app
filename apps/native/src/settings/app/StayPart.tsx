/** Settings → App → Stay connected: how long the app goes on after its person leaves it (`stayConnected.ts`). */

import { Text } from "react-native";
import { kit } from "../../dashboard/kit";
import { DEVICE_NAME } from "../../deviceName";
import { setStayMinutes, useStayMinutes } from "../../stayConnected";
import { STAY_CHOICES } from "../../stayMinutes";
import { Section } from "../../UsageTab";
import { Segments } from "./kit";

const CHOICES = STAY_CHOICES.map((each) => ({ value: each.minutes, label: each.label }));

export function StayPart() {
  const minutes = useStayMinutes();
  return (
    <Section title="Stay connected">
      <Text style={kit.muted}>
        The app stays connected for this time after you leave it. It is then ready immediately when
        you return, and running chats are up to date. Longer times use more battery and data.
      </Text>
      <Segments label="Stay connected" choices={CHOICES} chosen={minutes} onPick={setStayMinutes} />
      <Text style={kit.muted}>
        iOS allows this only for apps that play sound, so the app plays silence in the background.
        If your headphones switch to this {DEVICE_NAME} automatically, turn this off.
      </Text>
    </Section>
  );
}
