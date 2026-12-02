import { PALETTES } from "./palettes";

/** A look: a block of `src/styles/themes.css`, named by its id. */
export interface ThemeInfo {
  readonly id: string;
  readonly name: string;
  readonly family: string;
  readonly mode: "dark" | "light";
}

/** Every look: Tern's two, then the palette themes (`palettes.ts`). */
export const THEMES: readonly ThemeInfo[] = [
  { id: "tern-dark", name: "Tern Dark", family: "Tern", mode: "dark" },
  { id: "tern-light", name: "Tern Light", family: "Tern", mode: "light" },
  ...PALETTES.map(({ id, name, family, mode }) => ({ id, name, family, mode })),
];
