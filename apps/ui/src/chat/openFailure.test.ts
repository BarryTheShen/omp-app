import { AppFailure } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import { chatIsGone, lostWithTheLink, openFailureAction, openFailureText } from "./openFailure";

const failed = (startup?: "no_model" | "no_credentials" | "other") =>
  new AppFailure({
    code: "omp_exited",
    message: "omp stopped while it was starting. Try again.",
    retryable: true,
    ...(startup === undefined ? {} : { startup }),
  });

describe("why a chat could not open", () => {
  test("omp stopped for want of a model: the words say so and where to set it up in the app, not to try again", () => {
    const text = openFailureText(failed("no_model"));
    expect(text).toContain("model is not set up");
    expect(text).toContain("Settings → Providers → Sign-in");
    expect(text).not.toContain("Try again");
    expect(openFailureText(failed("no_credentials"))).toContain("Settings → Providers → Sign-in");
  });

  test("each startup reason gets its own words; a failure without one keeps its own", () => {
    const words = new Set(
      (["no_model", "no_credentials", "other"] as const).map((reason) =>
        openFailureText(failed(reason)),
      ),
    );
    expect(words.size).toBe(3);
    expect(openFailureText(failed())).toBe(
      "Could not open this chat. omp stopped while it was starting. Try again.",
    );
    expect(openFailureText(new Error("This chat is not in the list"))).toBe(
      "Could not open this chat. This chat is not in the list.",
    );
  });

  test("a chat the server no longer has says so in plain words, with New chat; so does one whose omp stopped as it started", () => {
    const missing = new AppFailure({
      code: "not_found",
      message: "Could not find the chat 01a1b3f2-0cfe-7293-8022-9e1d8b689bc7",
      retryable: false,
    });
    expect(openFailureText(missing)).toBe(
      "Could not open this chat. It is no longer available on the server.",
    );
    expect(openFailureAction(missing)).toBe("new-chat");
    expect(openFailureAction(failed("no_model"))).toBe("new-chat");
  });

  test("any other failure gets Try again; only a lost link opens the chat again by itself", () => {
    const timedOut = new AppFailure({
      code: "unavailable",
      message: "The connection to the server timed out",
      retryable: true,
    });
    expect(openFailureAction(timedOut)).toBe("reopen");
    expect(openFailureAction(failed())).toBe("reopen");
    expect(openFailureAction(new Error("This chat is not in the list"))).toBe("reopen");
    expect(lostWithTheLink(timedOut)).toBe(true);
    expect(lostWithTheLink(failed())).toBe(false);
    expect(
      lostWithTheLink(
        new AppFailure({ code: "unavailable", message: "memory is off", retryable: false }),
      ),
    ).toBe(false);
    expect(lostWithTheLink(new Error("network"))).toBe(false);
  });

  test("only the server's own word that the chat is not there at all is a chat gone", () => {
    const gone = new AppFailure({
      code: "not_found",
      message: "Could not find the chat 01a1b3f2-0cfe-7293-8022-9e1d8b689bc7",
      retryable: false,
      notFoundReason: "chat_gone",
    });
    expect(chatIsGone(gone)).toBe(true);
    // A not_found that says nothing of the kind (omp stopped as it opened a chat that exists), and any other failure.
    expect(
      chatIsGone(new AppFailure({ code: "not_found", message: "omp stopped", retryable: false })),
    ).toBe(false);
    expect(chatIsGone(failed())).toBe(false);
    expect(chatIsGone(new Error("Thread was not found"))).toBe(false);
  });
});
