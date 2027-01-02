import { describe, expect, test } from "bun:test";
import { OAuthCallbackFlow } from "@oh-my-pi/pi-ai/oauth/callback-server";
import { SIGN_IN_MS, SignIn, SignInCancelled, type SignInDialogs } from "./sign-in";

/**
 * Dialogs whose questions wait until their signal aborts, as the host's do when omp ends one, and then answer nothing;
 * a signal aborted already opens none, as the host's (`ui-context.ts`).
 */
const waitingDialogs: SignInDialogs = {
  input: (_title, _placeholder, options) =>
    new Promise((resolve) => {
      if (options?.signal?.aborted === true) resolve(undefined);
      options?.signal?.addEventListener("abort", () => resolve(undefined), { once: true });
    }),
};

describe("a sign-in's questions", () => {
  test("a question omp ends itself (its own browser answered first) answers nothing and leaves the sign-in running", async () => {
    const signIn = new SignIn(waitingDialogs, "Test");
    const omp = new AbortController();
    const asked = signIn.ask("Paste the address", undefined, omp.signal);
    omp.abort();
    expect(await asked).toBe("");
    expect(signIn.cancelled).toBe(false);
  });

  test("a stop ends an open question and the sign-in's run, and a later question is not asked", async () => {
    const signIn = new SignIn(waitingDialogs, "Test");
    const asked = signIn.ask("Paste the address");
    const run = signIn.run(new Promise(() => {}));
    signIn.cancel();
    await expect(asked).rejects.toBeInstanceOf(SignInCancelled);
    expect(await run).toEqual({ cancelled: true });
    await expect(signIn.ask("Again")).rejects.toBeInstanceOf(SignInCancelled);
  });
});

/** One of omp's sign-ins, stopped by `signal`; it opens no port. */
class Flow extends OAuthCallbackFlow {
  constructor(signal: AbortSignal) {
    super({ signal }, { preferredPort: 0, manualInputOnly: true });
  }
  async generateAuthUrl() {
    return { url: "https://login.example.invalid" };
  }
  async exchangeToken() {
    return { access: "a", refresh: "r", expires: 0 };
  }
}

/**
 * A signal whose time runs out, as omp's own does. Not `AbortSignal.timeout`: with nothing else to wait for, it never fires
 * in `bun test` on Windows (Bun 1.3.14), and the whole run stands still.
 */
function runsOut(): AbortSignal {
  const time = new AbortController();
  setTimeout(() => time.abort(new DOMException("The operation timed out.", "TimeoutError")), 1);
  return time.signal;
}

describe("how long a sign-in may take", () => {
  test("omp's own wait is half an hour, not its five minutes", async () => {
    const flow = new Flow(runsOut());
    expect(flow.timeoutMs).toBeLessThan(SIGN_IN_MS);
    await expect(flow.login()).rejects.toThrow();
    expect(flow.timeoutMs).toBe(SIGN_IN_MS);
  });

  test("one that ended on its time, or whose port another holds, says so in plain words", async () => {
    // The same words as omp's own time running out: its signal and this one are one to it.
    const late = new SignIn(waitingDialogs, "Test").run(new Flow(runsOut()).login());
    await expect(late).rejects.toThrow("The sign-in expired after 30 minutes");
    const taken = "OAuth callback port 54545 is in use, but anthropic needs it";
    await expect(
      new SignIn(waitingDialogs, "Test").run(Promise.reject(new Error(taken))),
    ).rejects.toThrow("Another sign-in is still active");
    await expect(
      new SignIn(waitingDialogs, "Test").run(Promise.reject(new Error("Other"))),
    ).rejects.toThrow("Other");
  });
});
