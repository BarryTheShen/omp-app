/**
 * The plugin that searches the web and reads its pages. It would also have another model answer from a page, sign in to a
 * site by a profile, and go by search engines and ways the person has set up for it: a chat of the app has none of these,
 * so the agent is not asked for them. An answer of another model's would stand in no count of what the chat costs.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { PI_FOLDER } from "./environment";
import { without, withTools } from "./plugins";

writeFileSync(
  join(PI_FOLDER, "web-search.json"),
  JSON.stringify({
    fetch: { allowedModes: ["readable", "raw"] },
    githubClone: { clonePath: join(PI_FOLDER, "repositories") },
  }),
);

const LEFT_OUT: Readonly<Record<string, readonly string[]>> = {
  web_search: ["objective", "category", "model", "provider", "workflow", "proxy"],
  fetch_content: ["prompt", "model", "auth", "proxy", "redirects"],
};

const web: ExtensionFactory = async (pi) => {
  const { default: plugin } = (await import("pi-web-access/dist/index.js")) as {
    readonly default: ExtensionFactory;
  };
  return plugin(withTools(pi, (tool) => pi.registerTool(without(tool, LEFT_OUT[tool.name] ?? []))));
};
export default web;
