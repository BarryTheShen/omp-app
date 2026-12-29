/** omp's model hub through the chat on screen, read again after each change. */
import type { ModelHub } from "@omp-app/contracts/chat-host";
import { useCallback, useEffect, useState } from "react";
import { Alert } from "react-native";
import type { NativeChat } from "../../chat";
import { serverOrigin } from "../../connection";
import { useFocusedOmpChat } from "../../focusedChat";
import { modelCache } from "../../modelCache";
import { failureWords } from "../app/kit";

export interface Hub {
  readonly chat: NativeChat | null;
  readonly hub: ModelHub | null;
  /** Why it could not be read. A change refused is told over the page: far down its list of models a line is not seen. */
  readonly problem: string | null;
  /** omp's line for the last change. */
  readonly said: string | null;
  /** Runs a change, then reads the hub again; its answer (omp's line) shows as `said`. */
  readonly change: (run: (chat: NativeChat) => Promise<string>) => void;
  readonly busy: boolean;
}

export function useHub(): Hub {
  const chat = useFocusedOmpChat();
  // The hub the server sent last shows at once; its answer replaces it (over a slow link it takes seconds).
  const [hub, setHub] = useState<ModelHub | null>(() => modelCache(serverOrigin()).hub());
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const read = useCallback(async (): Promise<void> => {
    if (chat === null) return;
    try {
      const read = await chat.modelHub();
      modelCache(serverOrigin()).keepHub(read);
      setHub(read);
    } catch (failure) {
      setProblem(`The models could not be read: ${failureWords(failure)}`);
    }
  }, [chat]);
  useEffect(() => {
    void read();
  }, [read]);
  const change = (run: (chat: NativeChat) => Promise<string>): void => {
    if (chat === null) return;
    setBusy(true);
    setProblem(null);
    setSaid(null);
    run(chat)
      .then(setSaid, (failure: unknown) => Alert.alert("Not changed", failureWords(failure)))
      .then(read)
      .finally(() => setBusy(false));
  };
  return { chat, hub, problem, said, change, busy };
}
