import type { AppClient } from "@omp-app/client";
import { DevicesPort, SHOWN_CODE_ASKED_MS, type ShownCodeState } from "@omp-app/contracts";
import { useEffect, useRef, useState } from "react";

/** The codes one opening shows one after the other by itself, two minutes each; then it waits for a press. */
const CODES_BY_ITSELF = 5;

export type CodeShown =
  | { readonly state: "making" }
  | { readonly state: "failed"; readonly message: string }
  | { readonly state: "shown"; readonly link: string }
  | Exclude<ShownCodeState, { readonly state: "shown" }>;

const failureText = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/**
 * A code for a new device to scan, for as long as the caller shows it (`showCode`): it asks each second how the code
 * stands, which also keeps it alive, has a new one made as one runs out, and ends it with the caller.
 */
export function useShownCode(client: AppClient): {
  readonly code: CodeShown;
  /** Allows or turns down the device that scanned it. */
  readonly answer: (allow: boolean) => void;
  readonly another: () => void;
} {
  const [code, setCode] = useState<CodeShown>({ state: "making" });
  const [round, setRound] = useState(0);
  const made = useRef(0);
  const id = useRef<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: each round is a code of its own
  useEffect(() => {
    const devices = client.port(DevicesPort);
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = async (): Promise<void> => {
      made.current += 1;
      const shown = await devices.showCode({});
      if (!live) {
        void devices.hideCode({ id: shown.id }).catch(() => undefined);
        return;
      }
      id.current = shown.id;
      setCode({ state: "shown", link: shown.link });
      const ask = async (): Promise<void> => {
        // A question lost with the line is asked again as it is back; the code may be over by then.
        const now = await devices.shownCode({ id: shown.id }).catch(() => null);
        if (!live) return;
        if (now?.state === "over" && made.current < CODES_BY_ITSELF) {
          setRound((before) => before + 1);
          return;
        }
        if (now !== null) setCode(now.state === "shown" ? { ...now, link: shown.link } : now);
        // Answered or over, nothing more is to come.
        if (now === null || now.state === "shown" || now.state === "asks")
          timer = setTimeout(() => void ask(), SHOWN_CODE_ASKED_MS);
      };
      timer = setTimeout(() => void ask(), SHOWN_CODE_ASKED_MS);
    };
    void show().catch((failure: unknown) => {
      if (live) setCode({ state: "failed", message: failureText(failure) });
    });
    return () => {
      live = false;
      clearTimeout(timer);
      if (id.current !== null) void devices.hideCode({ id: id.current }).catch(() => undefined);
      id.current = null;
    };
  }, [client, round]);

  return {
    code,
    answer(allow) {
      if (code.state !== "asks" || id.current === null) return;
      const { requestId, name } = code;
      setCode({ state: allow ? "allowed" : "denied", name });
      client
        .port(DevicesPort)
        .answerCode({ id: id.current, requestId, allow })
        .then(
          (now) => {
            if (now.state !== "shown") setCode(now);
          },
          (failure: unknown) => setCode({ state: "failed", message: failureText(failure) }),
        );
    },
    another() {
      made.current = 0;
      setCode({ state: "making" });
      setRound((before) => before + 1);
    },
  };
}
