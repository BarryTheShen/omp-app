/** The modules whose state is each page's own, named before any of the app is read. */

import { mock } from "bun:test";
import { resolve } from "node:path";
import { device, ownFor } from "../pages/own";

const ui = resolve(import.meta.dir, "../../../ui/src");
const phone = resolve(import.meta.dir, "../../src");
for (const each of ["firstPrompts", "savedTitles", "sendingHere", "unsent"])
  ownFor(`${ui}/chat/${each}.ts`);
for (const each of ["chat/keptBoxes", "chat/boxUploads", "place/chatCache"])
  ownFor(`${ui}/${each}.ts`);
ownFor(`${ui}/standing/persistentChats.ts`);
mock.module(`${phone}/connection.ts`, () => ({ serverOrigin: () => `https://${device()}` }));
for (const each of ["boxAttachments", "boxBack"]) ownFor(`${phone}/${each}.ts`);
