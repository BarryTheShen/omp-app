import { AgentWake } from "@omp-app/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { useTypedGoal } from "../goal/typedGoal";
import { wakeTyped } from "./forms";
import { useTyped } from "./typed";
import { Wakes } from "./Wakes";
import { newAgent } from "./words";

// The window that says whether it is a phone is not here.
vi.mock("../phone", () => ({ usePhone: () => false }));

/** Shows a form as a page that opens anew would, and hands out what changes it. */
function open<T extends string | object>(
  form: string,
): {
  readonly typed: T | null;
  readonly type: (to: T | null) => void;
} {
  const shown: { typed: T | null; type: (to: T | null) => void }[] = [];
  const Page = () => {
    const [typed, type] = useTyped<T>(form);
    shown.push({ typed, type });
    return null;
  };
  renderToStaticMarkup(<Page />);
  const [page] = shown;
  if (page === undefined) throw new Error("not shown");
  return page;
}

it("keeps what is typed in a form while its page is not there, until it is saved or cancelled", () => {
  open<string>("brief:scout").type("Look for internsh");
  expect(open("brief:scout").typed).toBe("Look for internsh");
  expect(open("brief:other").typed).toBeNull();
  open("brief:scout").type(null);
  expect(open("brief:scout").typed).toBeNull();
});

it("a goal half typed is there again after its form closed, until it is set or cancelled", () => {
  const form = (chat: string) => {
    let shown: ReturnType<typeof useTypedGoal> | undefined;
    const Page = () => {
      shown = useTypedGoal(chat);
      return null;
    };
    renderToStaticMarkup(<Page />);
    if (shown === undefined) throw new Error("not shown");
    return shown;
  };
  const typing = form("one");
  typing.change({ objective: "Tidy the notes" });
  typing.change({ budget: "1.5" });
  expect(form("one")).toMatchObject({ objective: "Tidy the notes", budgetWrong: true });
  expect(form("two")).toMatchObject({ objective: "", budget: "", tokens: undefined });
  typing.clear();
  expect(form("one").objective).toBe("");
});

it("shows the form of a wake again with what was typed, and none for a wake that was taken away meanwhile", () => {
  const wake = AgentWake.parse({ id: "w1", on: true, text: "", kind: "program", name: "backup" });
  const page = (wakes: AgentWake[]) =>
    renderToStaticMarkup(
      <Wakes
        agent={{ ...newAgent("Scout", "Look", [], 0), wakes }}
        problems={{}}
        change={async () => undefined}
      />,
    );
  const form = { kind: "program", id: "w1", typed: { ...wakeTyped(wake), text: "Say whether" } };
  open("wake:scout").type(form);
  expect(page([wake])).toContain("Say whether");
  expect(page([])).toContain("Add");
  open("wake:scout").type(null);
});
