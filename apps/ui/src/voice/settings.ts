import { SpeechSettingsRead, SpeechToTextPort } from "@omp-app/contracts";
import { useState } from "react";
import { known } from "../known";
import { checkedBy, lastSeen } from "../lastSeen";

/** Voice input's settings as this device saw them last, then as the server has them; null until either is known. */
export const useVoiceSettings = known<SpeechSettingsRead>({
  kept: lastSeen("voice.settings", checkedBy(SpeechSettingsRead)),
  read: (client) => client.port(SpeechToTextPort).settings({}),
  changes: (client) => client.subscribe(SpeechToTextPort, "settingsChanged"),
});

/**
 * The words to recognise as their field shows them: what is typed in it until that is in force, else what is in force,
 * also once another device changed it. A field that kept the words it was opened with saved them over newer ones.
 */
export function useWords(inForce: string): [words: string, type: (words: string) => void] {
  const [typed, setTyped] = useState<string | null>(null);
  if (typed === inForce) setTyped(null);
  return [typed ?? inForce, setTyped];
}
