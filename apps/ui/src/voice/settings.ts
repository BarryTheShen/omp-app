import { SpeechSettingsRead, SpeechToTextPort } from "@omp-app/contracts";
import { known } from "../known";
import { checkedBy, lastSeen } from "../lastSeen";

/** Voice input's settings as this device saw them last, then as the server has them; null until either is known. */
export const useVoiceSettings = known<SpeechSettingsRead>({
  kept: lastSeen("voice.settings", checkedBy(SpeechSettingsRead)),
  read: (client) => client.port(SpeechToTextPort).settings({}),
  changes: (client) => client.subscribe(SpeechToTextPort, "settingsChanged"),
});
