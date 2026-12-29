import { expect, test } from "bun:test";
import { outlineOf, type PageDocument, type Thing } from "./outline";

/** A page's things as Chrome gives them, each `[role, name, more, ...what is in it]`. */
type Told = readonly [role: string, name: string, more: Partial<Thing>, ...within: Told[]];

function pageOf(told: Told, mark = "", framed: PageDocument["framed"] = new Map()): PageDocument {
  const things: Thing[] = [];
  const add = ([role, name, more, ...within]: Told): string => {
    const nodeId = `${things.length + 1}`;
    const place = things.length;
    things.push({ nodeId });
    const childIds = within.map(add);
    things[place] = {
      nodeId,
      backendDOMNodeId: Number(nodeId),
      role: { value: role },
      name: { value: name },
      childIds,
      ...more,
    };
    return nodeId;
  };
  add(told);
  return { things, mark, framed };
}

const is = (name: string, value: unknown) => ({ name, value: { value } });
const lines = (told: Told, from?: number) => outlineOf(pageOf(told), from);

test("what says something has a line, what can be used a mark, and what only holds others none", () => {
  expect(
    lines([
      "RootWebArea",
      "Shop",
      { properties: [is("url", "https://shop.example/list")] },
      [
        "generic",
        "",
        {},
        ["heading", "Tea", { properties: [is("level", 1)] }, ["StaticText", "Tea", {}]],
        ["StaticText", "Two", {}],
        ["StaticText", "kinds", {}],
        ["image", "A pot", {}],
      ],
      [
        "link",
        "Green",
        { properties: [is("url", "https://shop.example/green?a=1")] },
        ["StaticText", "Green", {}],
      ],
      ["link", "Maker", { properties: [is("url", "https://maker.example/")] }],
      [
        "textbox",
        "How much",
        { value: { value: "2 kg" }, properties: [is("focused", true), is("required", true)] },
      ],
      ["checkbox", "Gift", { properties: [is("checked", "mixed")] }],
      ["button", "More", { properties: [is("expanded", false), is("disabled", true)] }],
    ]),
  ).toEqual([
    '- heading "Tea" (level 1)',
    "- Two kinds",
    '- image "A pot"',
    '- link "Green" [e8] → /green?a=1',
    '- link "Maker" [e10] → https://maker.example/',
    '- textbox "How much" [e11] (focused, required): 2 kg',
    '- checkbox "Gift" [e12] (partly checked)',
    '- button "More" [e13] (shut, disabled)',
  ]);
});

test("a row is said by its words once, with only what can be used in it below", () => {
  expect(
    lines([
      "RootWebArea",
      "",
      {},
      [
        "table",
        "",
        {},
        [
          "row",
          "Oolong 4.20 Buy",
          {},
          ["cell", "Oolong", {}, ["StaticText", "Oolong", {}]],
          ["cell", "4.20", {}, ["StaticText", "4.20", {}]],
          ["cell", "Buy", {}, ["button", "Buy", {}, ["StaticText", "Buy", {}]]],
        ],
        ["row", "Assam 3.10", {}],
      ],
    ]),
  ).toEqual([
    "- table",
    '  - row "Oolong 4.20 Buy"',
    '    - button "Buy" [e9]',
    '  - row "Assam 3.10"',
  ]);
});

test("a part with one thing in it is that thing, and what is hidden from readers only holds the rest", () => {
  expect(
    lines([
      "RootWebArea",
      "",
      {},
      [
        "list",
        "",
        {},
        ["listitem", "", {}, ["link", "One", {}]],
        ["listitem", "", {}, ["link", "Two", {}]],
      ],
      ["navigation", "", {}, ["list", "", {}, ["listitem", "", {}, ["link", "Home", {}]]]],
      ["none", "", { ignored: true }, ["StaticText", "Seen all the same", {}]],
    ]),
  ).toEqual([
    "- list",
    '  - link "One" [e4]',
    '  - link "Two" [e6]',
    '- link "Home" [e10]',
    "- Seen all the same",
  ]);
});

test("what is framed in a page stands in its frame, with marks of its own", () => {
  const inner = pageOf(
    ["RootWebArea", "", {}, ["button", "Pay", {}], ["StaticText", "Safe", {}]],
    "f1",
  );
  const outer = pageOf(
    ["RootWebArea", "", {}, ["Iframe", "Payment", {}]],
    "",
    new Map([[2, inner]]),
  );
  expect(outlineOf(outer)).toEqual(['- frame "Payment"', '  - button "Pay" [f1e2]', "  - Safe"]);
});

test("one thing of a page is given alone", () => {
  const page: Told = [
    "RootWebArea",
    "",
    {},
    ["heading", "Top", {}],
    ["form", "Order", {}, ["button", "Send", {}]],
  ];
  expect(lines(page, 3)).toEqual(['- form "Order"', '  - button "Send" [e4]']);
  expect(lines(page, 99)).toEqual([]);
});
