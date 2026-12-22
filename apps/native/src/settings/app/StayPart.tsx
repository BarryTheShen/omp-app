/** Settings → App → Stay connected: how long the app goes on after its person leaves it (`stayConnected.ts`). */
import { Text } from "react-native";
import { kit } from "../../dashboard/kit";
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
        After you leave the app it stays connected this long, so it is ready at once when you come
        back and your running chats are up to date. Longer uses more battery and data.
      </Text>
      <Segments label="Stay connected" choices={CHOICES} chosen={minutes} onPick={setStayMinutes} />
      <Text style={kit.muted}>
        iOS allows this only to an app that plays sound, so it plays silence beside whatever else
        plays. If your headphones switch to this iPhone by themselves, turn it off.
      </Text>
    </Section>
  );
}
