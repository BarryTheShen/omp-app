import { stat } from "node:fs/promises";
import { join } from "node:path";

/** What omp reads as a chat starts, from its agent folder: settings, models, keys, MCP servers and instructions. */
const OF_OMP = [
  "config.yml",
  "config.yaml",
  "models.yml",
  "models.yaml",
  "mcp.json",
  ".env",
  "AGENTS.md",
  "SYSTEM.md",
  "APPEND_SYSTEM.md",
  "RULES.md",
];
/** The same, from the folder the chat works in. */
const OF_FOLDER = [
  "AGENTS.md",
  "CLAUDE.md",
  ".mcp.json",
  ".env",
  ".omp/config.yml",
  ".omp/mcp.json",
  ".omp/AGENTS.md",
  ".omp/SYSTEM.md",
  ".omp/RULES.md",
];

/** When one of the files a chat in `folder` starts from was changed last, or put there (epoch ms); 0 while it has none. */
export async function startFilesChangedAt(agentDir: string, folder: string): Promise<number> {
  const files = [
    ...OF_OMP.map((name) => join(agentDir, name)),
    ...OF_FOLDER.map((name) => join(folder, name)),
  ];
  const times = files.map((file) =>
    stat(file).then(
      ({ ctimeMs }) => ctimeMs,
      () => 0,
    ),
  );
  return Math.max(...(await Promise.all(times)));
}
