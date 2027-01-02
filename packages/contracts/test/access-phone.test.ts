import { describe, expect, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import {
  type PhoneAllowance,
  phoneAddProof,
  phoneAllowProof,
  phoneCode,
  readPhoneCode,
  type Sha256,
} from "../src/ports/A0";

const MACHINE = "am_AAAAAAAAAAAAAAAAAAAAAA";
const KEY = "k".repeat(43);
const sha256: Sha256 = (bytes) => new Uint8Array(createHash("sha256").update(bytes).digest());

const ALLOWANCE: PhoneAllowance = {
  phone: "p".repeat(22),
  number: "n".repeat(43),
  threadId: "01a1",
  chat: "Fix “the” Büro 🔧",
  minutes: 60,
  folders: [{ path: "~/projects/omp", write: true }],
};

describe("allowing a request from a phone", () => {
  test("a code says its computer and its key, and no other text is one", () => {
    expect(readPhoneCode(` ${phoneCode(MACHINE, KEY)}\n`)).toEqual({
      machineId: MACHINE,
      key: KEY,
    });
    for (const other of [
      "https://server.example/#scan=AAAAAAAAAAAAAAAAAAAAAA",
      `omp-app-access:2:${MACHINE}:${KEY}`,
      `omp-app-access:1:${MACHINE}:${KEY}k`,
      `omp-app-access:1:${MACHINE}`,
      "",
    ])
      expect(readPhoneCode(other)).toBeNull();
  });

  test("a proof is HMAC-SHA-256 with the code's key, over one text for the same parts", async () => {
    const text =
      '["omp-app access phone 1","allow","pppppppppppppppppppppp","nnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnn","01a1","Fix \\u201cthe\\u201d B\\u00fcro \\ud83d\\udd27",60,[["~/projects/omp",true]]]';
    const key = createHash("sha256").update(KEY).digest();
    expect(await phoneAllowProof(sha256, KEY, ALLOWANCE)).toBe(
      createHmac("sha256", key).update(text).digest("base64url"),
    );
  });

  test("another chat, name, time, folder, use, number, phone or key is another proof", async () => {
    const changes: readonly Partial<PhoneAllowance>[] = [
      {},
      { phone: "q".repeat(22) },
      { number: "m".repeat(43) },
      { threadId: "01a2" },
      { chat: "Fix “the” Büro" },
      { minutes: 61 },
      { folders: [] },
      { folders: [{ path: "~/projects/omp", write: false }] },
      { folders: [{ path: "~/projects", write: true }] },
      { folders: [...ALLOWANCE.folders, { path: "~/notes", write: false }] },
    ];
    const proofs = await Promise.all(
      changes.map((change) => phoneAllowProof(sha256, KEY, { ...ALLOWANCE, ...change })),
    );
    proofs.push(await phoneAllowProof(sha256, "x".repeat(43), ALLOWANCE));
    proofs.push(await phoneAddProof(sha256, KEY, { id: ALLOWANCE.phone, name: "iPhone" }));
    proofs.push(await phoneAddProof(sha256, KEY, { id: ALLOWANCE.phone, name: "iPad" }));
    expect(new Set(proofs).size).toBe(proofs.length);
  });
});
