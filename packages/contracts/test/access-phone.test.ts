import { describe, expect, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import {
  type PhoneAllowance,
  phoneAddProof,
  phoneAllowText,
  phoneCode,
  readPhoneCode,
  type Sha256,
} from "../src/ports/A0";

const MACHINE = "am_AAAAAAAAAAAAAAAAAAAAAA";
const SECRET = "s".repeat(43);
const sha256: Sha256 = (bytes) => new Uint8Array(createHash("sha256").update(bytes).digest());

const ALLOWANCE: PhoneAllowance = {
  phone: "p".repeat(22),
  number: "n".repeat(43),
  threadId: "01a1",
  chat: "Fix “the” Büro 🔧",
  minutes: 60,
  folders: [{ path: "~/projects/omp", write: true }],
  shared: [{ path: "/home/ada/notes", write: false }],
};

describe("allowing a request from a phone", () => {
  test("a code says which computer it is, its own name and the secret, and no other text is one", () => {
    const code = { machineId: MACHINE, name: "work-laptop", secret: SECRET };
    expect(readPhoneCode(` ${phoneCode(code)}\n`)).toEqual(code);
    for (const other of [
      "https://server.example/#scan=AAAAAAAAAAAAAAAAAAAAAA",
      `omp-app-access:2:${MACHINE}:laptop:${SECRET}`,
      `omp-app-access:1:${MACHINE}:laptop:${SECRET}s`,
      `omp-app-access:1:${MACHINE}:Laptop:${SECRET}`,
      `omp-app-access:1:${MACHINE}:${SECRET}`,
      `omp-app-access:1:${MACHINE}:laptop`,
      "",
    ])
      expect(readPhoneCode(other)).toBeNull();
  });

  test("a phone adds itself with HMAC-SHA-256 under the code's secret, over its id, its name and its public key", async () => {
    const phone = { id: "p".repeat(22), name: "Büro", key: "k".repeat(43) };
    const text = `["omp-app access phone 1","add","${phone.id}","B\\u00fcro","${phone.key}"]`;
    const secret = createHash("sha256").update(SECRET).digest();
    expect(await phoneAddProof(sha256, SECRET, phone)).toBe(
      createHmac("sha256", secret).update(text).digest("base64url"),
    );
  });

  test("what a phone signs is one text for the same parts, all of it ASCII", () => {
    expect(phoneAllowText(ALLOWANCE)).toBe(
      '["omp-app access phone 1","allow","pppppppppppppppppppppp","nnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnn","01a1","Fix \\u201cthe\\u201d B\\u00fcro \\ud83d\\udd27",60,[["~/projects/omp",true]],[["/home/ada/notes",false]]]',
    );
  });

  test("another chat, name, time, folder, use, number or phone is another text", () => {
    const [folder, notes] = [{ path: "~/projects/omp", write: true }, ...ALLOWANCE.shared];
    const changes: readonly Partial<PhoneAllowance>[] = [
      {},
      { phone: "q".repeat(22) },
      { number: "m".repeat(43) },
      { threadId: "01a2" },
      { chat: "Fix “the” Büro" },
      { minutes: 61 },
      { folders: [] },
      { folders: [{ ...folder, write: false }] },
      { folders: [{ path: "~/projects", write: true }] },
      { folders: [folder, { path: "~/notes", write: false }] },
      { shared: [] },
      { shared: [{ path: "/home/ada/notes", write: true }] },
      // The same folders, but as the chat's own.
      { folders: [folder, ...(notes === undefined ? [] : [notes])], shared: [] },
    ];
    const texts = changes.map((change) => phoneAllowText({ ...ALLOWANCE, ...change }));
    expect(new Set(texts).size).toBe(texts.length);
  });
});
