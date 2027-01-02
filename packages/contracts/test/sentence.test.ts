import { expect, test } from "bun:test";
import { asSentence } from "../src/core/sentence";

test("a reason from elsewhere reads as a sentence of its own", () => {
  expect(asSentence("permission denied")).toBe("Permission denied.");
  expect(asSentence(" the disk is full.\n")).toBe("The disk is full.");
  expect(asSentence("Try again later?")).toBe("Try again later?");
  expect(asSentence("still loading…")).toBe("Still loading…");
  expect(asSentence("it said “no”")).toBe("It said “no”.");
  expect(asSentence("it said “Not now.”")).toBe("It said “Not now.”");
  expect(asSentence("")).toBe("");
});

test("names that are written small, paths, commands and code keep their first letter", () => {
  expect(asSentence("git: not a repository")).toBe("git: not a repository.");
  expect(asSentence("omp's log is empty")).toBe("omp's log is empty.");
  expect(asSentence("/srv/app is not a folder")).toBe("/srv/app is not a folder.");
  expect(asSentence("--port needs a number")).toBe("--port needs a number.");
  expect(asSentence("readFile failed")).toBe("readFile failed.");
  expect(asSentence("config.yml")).toBe("config.yml");
  expect(asSentence("timeout: no answer in 5 s")).toBe("Timeout: no answer in 5 s.");
});
