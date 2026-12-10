import { describe, expect, test } from "bun:test";
import { plistString } from "../scripts/plist";

// `Expo.plist` as Xcode leaves it in a built app (binary), and as Expo writes it into the project (XML): the publish
// script reads the installed build's runtime version from either. The binary one was written by Python's plistlib.
const binary = Buffer.from(
  "YnBsaXN0MDDXAQIDBAUGBwgJCg0ODxBfEBZFWFVwZGF0ZXNDaGVja09uTGF1bmNoXxAQRVhVcGRhdGVzRW5hYmxlZF8QF0VYVXBkYXRlc1JlcXVlc3RIZWFkZXJzXxAXRVhVcGRhdGVzUnVudGltZVZlcnNpb25cRVhVcGRhdGVzVVJMVExvbmdUTm90ZVZBTFdBWVMJ0QsMXm9tcC1kZXZpY2Uta2V5UF8QEGZpbGU6ZmluZ2VycHJpbnRfECxodHRwczovL3VwZGF0ZXMuaW52YWxpZC9hcHAtdXBkYXRlcy9tYW5pZmVzdF8QKHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHhpAEcAcgD8AN8AZQAsACBm9GWwAAgAFwAwAEMAXQB3AIQAiQCOAJUAlgCZAKgAqQC8AOsBFgAAAAAAAAIBAAAAAAAAABEAAAAAAAAAAAAAAAAAAAEp",
  "base64",
);
const xml = new TextEncoder().encode(
  `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>EXUpdatesEnabled</key><true/>
  <key>EXUpdatesRuntimeVersion</key>
  <string>file:fingerprint</string>
</dict></plist>`,
);

describe("an installed build's Expo.plist", () => {
  test("a binary plist's strings, short, long and not ASCII", () => {
    expect(plistString(binary, "EXUpdatesRuntimeVersion")).toBe("file:fingerprint");
    expect(plistString(binary, "EXUpdatesURL")).toBe(
      "https://updates.invalid/app-updates/manifest",
    );
    expect(plistString(binary, "Long")).toBe("x".repeat(40));
    expect(plistString(binary, "Note")).toBe("Grüße, 更新");
  });

  test("a key that is missing or not a string gives nothing", () => {
    expect(plistString(binary, "Missing")).toBeUndefined();
    expect(plistString(binary, "EXUpdatesEnabled")).toBeUndefined();
    expect(plistString(binary, "EXUpdatesRequestHeaders")).toBeUndefined();
  });

  test("an XML plist as Expo writes it", () => {
    expect(plistString(xml, "EXUpdatesRuntimeVersion")).toBe("file:fingerprint");
    expect(plistString(xml, "EXUpdatesEnabled")).toBeUndefined();
  });
});
