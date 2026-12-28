// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import { expect, it } from "vitest";
import { testPage, typeInto } from "../testPage";
import { RulesSection } from "./DashboardPage";

it("a rule being written stays, with its words, when the rules cannot be read again", async () => {
  const answer = async () => ({ scopes: [], state: "unavailable" });
  const client = {
    port: () => ({ usageRuleScopes: answer, read: answer }),
  } as unknown as AppClient;
  const rules = { rules: [], timeZone: "UTC" };
  const section = (problem: string | null) => (
    <RulesSection
      client={client}
      running={[]}
      rules={rules}
      problem={problem}
      reload={() => undefined}
    />
  );
  const { page, now, draw } = await testPage(section(null));
  await now(() => page.querySelector("button")?.click());
  const name = page.querySelector<HTMLInputElement>("form input[value='Day hours']");
  if (name === null) throw new Error("no form");
  await now(() => typeInto(name, "Nights"));
  await draw(section("Could not read the rules"));
  expect(page.textContent).toContain("Could not read the rules");
  expect(page.querySelector("form")?.contains(name)).toBe(true);
  expect(name.value).toBe("Nights");
});
