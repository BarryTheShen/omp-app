import type { ConfigWriteValue } from "@omp-app/contracts";
import { useState } from "react";

/**
 * Saves a value, or `"unset"` takes the setting out of the file (omp's default again). Answers whether it is saved; the
 * row says why it is not.
 */
export type Write = (value: ConfigWriteValue | "unset") => Promise<boolean>;

/**
 * What a setting's field shows, on the web and on the phone: what is typed in it, else the value in force. What was typed
 * gives way to the value in force only once it is saved: a write shows its value as the one in force at once and takes it
 * back when the server refuses it, and a field that followed lost a long list with it.
 */
export function useDraft(inForce: string, write: Write) {
  const [typed, setTyped] = useState<string | null>(null);
  return {
    draft: typed ?? inForce,
    type: (text: string) => setTyped(text === inForce ? null : text),
    revert: () => setTyped(null),
    save: (text: string, value: ConfigWriteValue | "unset"): void =>
      void write(value).then((saved) => {
        if (saved) setTyped((now) => (now === text ? null : now));
      }),
  };
}
