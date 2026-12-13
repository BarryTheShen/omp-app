import { describe, expect, test } from "bun:test";
import { withSecretPlaceholders } from "./user-text";

describe("a person's message with a secret's placeholder", () => {
  test("gets the placeholder back where omp left a secret chip out of its text", () => {
    const message = {
      role: "user",
      content: [{ type: "text", text: " is the key, please set it" }],
      richText: [
        { type: "secret", id: "", ref: "APIKEY_SZ4GXOKTZW8W:L" },
        " is the key, please set it",
      ],
      timestamp: 1,
    };
    expect(withSecretPlaceholders(message)).toEqual({
      ...message,
      content: [{ type: "text", text: "$$APIKEY_SZ4GXOKTZW8W:L$$ is the key, please set it" }],
    });
  });

  test("keeps pictures in their place, other chips as omp copies them, and a placeholder inside a paste", () => {
    const image = { type: "image", data: "aGk=", mimeType: "image/png" };
    const message = {
      role: "user",
      content: [image, { type: "text", text: "use  with /skill:deploy" }],
      richText: [
        "use ",
        { type: "paste", content: ["token ", { type: "secret", id: "", ref: "TOKEN_AB12" }] },
        " with ",
        { type: "skill", name: "deploy", path: "/x/SKILL.md" },
      ],
    };
    expect(withSecretPlaceholders(message).content).toEqual([
      image,
      { type: "text", text: "use token $$TOKEN_AB12$$ with /skill:deploy" },
    ]);
  });

  test("leaves a message without such a chip, a named secret's chip, and the AI's messages as they are", () => {
    const plain = { role: "user", content: "hello", richText: ["hello"] };
    const named = {
      role: "user",
      content: [{ type: "text", text: "@s:abc go" }],
      richText: [{ type: "secret", id: "abc" }, " go"],
    };
    const reply = {
      role: "assistant",
      content: [{ type: "text", text: "ok" }],
      richText: [{ type: "secret", id: "", ref: "X_1" }],
    };
    expect(withSecretPlaceholders(plain)).toBe(plain);
    expect(withSecretPlaceholders(named)).toBe(named);
    expect(withSecretPlaceholders(reply)).toBe(reply);
  });
});
