import type { AppClient } from "@omp-app/client";
/**
 * Runs `run` once the page's opening work is through: at least 2 seconds on, when every call has its answer and the link
 * has been quiet for 1.5 seconds (a stall on a bad link is quiet too, with answers still on their way), else after 30. For what the page wants soon but not first: on a slow link everything asked at the start
 * shares it with the chat's open, whose answers came seconds later behind them (a reload over a link like the owner's
 * from China, Dec 21). The iPhone app's pairing prompt uses it too. Returns what cancels it.
 */
export declare function whenLinkQuiet(client: Pick<AppClient, "quietMs" | "callsWaiting">, run: () => void): () => void;
/**
 * Resolves once no call waits for its answer, whatever else comes over the link: for what is loaded before anyone asks
 * for it, one small call after the other. A file tapped while the threads loaded ahead stood 4 s behind them, over a link
 * that answered a ping in 0.3 s (the owner, from China, Dec 24).
 */
export declare function whenNoneWaits(client: Pick<AppClient, "quietMs" | "callsWaiting">): Promise<void>;
