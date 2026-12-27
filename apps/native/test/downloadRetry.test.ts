import { describe, expect, test } from "bun:test";
import { againWhileBrokenOff, DOWNLOAD_TRIES } from "../src/downloadRetry";

const brokenOff = () =>
  new Error(
    "Failed to download new update: Asset download response was empty for URL: https://server/app-updates/assets/x.hbc",
  );

describe("an update's download on a link that breaks it off", () => {
  test("is tried again until it gets through", async () => {
    let tries = 0;
    const result = await againWhileBrokenOff(async () => {
      tries += 1;
      if (tries < 3) throw brokenOff();
      return "downloaded";
    });
    expect(result).toBe("downloaded");
    expect(tries).toBe(3);
  });

  test("gives up after its tries, with the link's failure", async () => {
    let tries = 0;
    await expect(
      againWhileBrokenOff(async () => {
        tries += 1;
        throw brokenOff();
      }),
    ).rejects.toThrow("response was empty");
    expect(tries).toBe(DOWNLOAD_TRIES);
  });

  test("any other failure stands at once", async () => {
    let tries = 0;
    await expect(
      againWhileBrokenOff(async () => {
        tries += 1;
        throw new Error("The update's signature does not match");
      }),
    ).rejects.toThrow("signature");
    expect(tries).toBe(1);
  });
});
