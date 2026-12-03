/**
 * Writes `menu.json`: the model menu's sections for many inputs (omp's models, its recent ones, the stars and hidden
 * models, a search), made by the web app's own `menuSections` (`apps/ui/src/models/menu.ts`), and the stars and hidden
 * models after each kind of change, made by the server's own rule (`applyModelPreferenceChange`). The desktop app's
 * Rust (`src/models.rs`) is held to them by `tests/menu.rs`, so both apps list the models the same way.
 *
 *   bun apps/qt/core/tests/fixtures/menu.ts
 */
import { applyModelPreferenceChange } from "../../../../../packages/contracts/src/ports/A1/model-preferences";
import { menuSections } from "../../../../ui/src/models/menu";

const model = (provider: string, id: string, name: string) => ({ provider, id, name });
const models = [
  model("anthropic", "claude-opus-5-5", "Claude Opus 5.5"),
  model("anthropic", "claude-sonnet-5-5", "Claude Sonnet 5.5"),
  model("anthropic", "claude-haiku-5-5", "Claude Haiku 5.5"),
  model("openai", "gpt-6-luna", "GPT-6 Luna"),
  model("openai", "gpt-5.6-luna", "GPT-5.6 Luna"),
  model("openrouter", "qwen/qwen3.8-flash", "Qwen3.8 Flash"),
  model("local", "basalt-flash-next", "Basalt Flash Next"),
];
const recent = [
  "openai/gpt-6-luna",
  "anthropic/claude-opus-5-5",
  "missing/gone",
  "local/basalt-flash-next",
  "openrouter/qwen/qwen3.8-flash",
  "anthropic/claude-haiku-5-5",
  "openai/gpt-5.6-luna",
];
const menus = [
  { name: "plain", favorites: [], hidden: [], query: "" },
  { name: "recent only", favorites: [], hidden: [], query: "", recent },
  {
    name: "starred and hidden",
    favorites: ["anthropic/claude-haiku-5-5", "openai/gpt-6-luna", "nobody/none"],
    hidden: ["local/basalt-flash-next", "openai/gpt-5.6-luna"],
    query: "",
    recent,
  },
  { name: "a starred model that is also hidden", favorites: ["openai/gpt-6-luna"], hidden: ["openai/gpt-6-luna"], query: "", recent },
  { name: "search by name", favorites: ["openai/gpt-6-luna"], hidden: [], query: "luna", recent },
  { name: "search by every word", favorites: [], hidden: ["openai/gpt-5.6-luna"], query: "  LUNA  5.6 ", recent },
  { name: "search by provider/id", favorites: [], hidden: [], query: "qwen/qwen3", recent },
  { name: "search that finds nothing", favorites: [], hidden: [], query: "nothing here", recent },
].map((menu) => {
  const input = { models, recent: menu.recent ?? [], favorites: menu.favorites, hidden: menu.hidden, query: menu.query };
  return { name: menu.name, input, output: menuSections(input) };
});

const start = { favorites: ["a/1", "b/2"], hidden: ["c/3"] };
const changes = [
  { model: "d/4", change: { favorite: true } },
  { model: "a/1", change: { favorite: true } },
  { model: "a/1", change: { favorite: false } },
  { model: "c/3", change: { favorite: true } },
  { model: "b/2", change: { hidden: true } },
  { model: "c/3", change: { hidden: false } },
  { model: "e/5", change: { hidden: true } },
  { model: "a/1", change: {} },
  { model: "c/3", change: { favorite: false, hidden: false } },
].map(({ model: key, change }) => ({ start, model: key, change, output: applyModelPreferenceChange(start, key, change) }));

await Bun.write(new URL("./menu.json", import.meta.url), `${JSON.stringify({ menus, changes }, null, 1)}\n`);
console.log(`menu.json: ${menus.length} menus and ${changes.length} changes, from the web app's and the server's own code.`);
