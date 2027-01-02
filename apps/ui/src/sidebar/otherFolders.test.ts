import type { FoundByName } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { ofOtherFolders } from "./otherFolders";

test("a search lists other folders' chats alone, and none an older server gives no place for", () => {
  const at = (folder: string) => ({ folder, sessionFile: `${folder}/s.jsonl`, updatedAt: "" });
  const found = [
    { id: "here", name: "Release", at: at("/work") },
    { id: "there", name: "Release notes", at: at("/website") },
    { id: "unplaced", name: "Release plan" },
  ] as unknown as FoundByName[];
  expect(ofOtherFolders(found, "/work" as never).map((chat) => chat.id)).toEqual(["there"]);
});
