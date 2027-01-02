/** omp's model hub through the chat on screen, read again after each change. */
import { asSentence } from "@omp-app/contracts";
import type { ModelHub } from "@omp-app/contracts/chat-host";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Alert } from "react-native";
import { afterOutage } from "../../../../ui/src/follow";
import type { NativeChat } from "../../chat";
import { serverOrigin } from "../../connection";
import { useFocusedOmpChat } from "../../focusedChat";
import { followHubs, modelCache } from "../../modelCache";
import { sayFailure } from "../../panelReads";

export interface Hub {
  readonly chat: NativeChat | null;
  readonly hub: ModelHub | null;
  /** Why it could not be read. A change refused is told over the page: far down its list of models a line is not seen. */
  readonly problem: string | null;
  /** omp's line for the last change. */
  readonly said: string | null;
  /** Runs a change, then reads the hub again, and ends with that; its answer (omp's line) shows as `said`. */
  readonly change: (run: (chat: NativeChat) => Promise<string>) => Promise<void>;
  readonly busy: boolean;
}

export function useHub(): Hub {
  const chat = useFocusedOmpChat();
  // The hub the server sent last shows at once; its answer replaces it (over a slow link it takes seconds), on every
  // page that shows it: going back from a role led to a list with the role's old model.
  const hub = useSyncExternalStore(followHubs, () => modelCache(serverOrigin()).hub());
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const read = useCallback(async (): Promise<void> => {
    if (chat === null) return;
    try {
      modelCache(serverOrigin()).keepHub(await chat.modelHub());
      setProblem(null);
    } catch (failure) {
      setProblem(`Could not load the models. ${asSentence(sayFailure(failure))}`);
    }
  }, [chat]);
  useEffect(() => {
    void read();
    return chat === null ? undefined : afterOutage(chat.client, () => void read());
  }, [chat, read]);
  const change = async (run: (chat: NativeChat) => Promise<string>): Promise<void> => {
    if (chat === null) return;
    setBusy(true);
    setProblem(null);
    setSaid(null);
    await run(chat)
      .then(setSaid, (failure: unknown) => Alert.alert("Not changed", sayFailure(failure)))
      .then(read)
      .finally(() => setBusy(false));
  };
  return { chat, hub, problem, said, change, busy };
}
