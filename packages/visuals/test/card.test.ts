import { expect, test } from "bun:test";
import { CARD_RUNTIME, cardNames, cardProgram } from "../src";

/** Runs the runtime as a host does, in a process of its own (it deletes the network globals of the one it runs in). */
async function host(steps: string): Promise<unknown[]> {
  const script = `
const out = [];
globalThis.__post = (message) => out.push(message);
${CARD_RUNTIME}
${steps}
await new Promise((done) => setTimeout(done, 0));
process.stdout.write(JSON.stringify({ out, fetch: typeof fetch, xhr: typeof XMLHttpRequest }));
`;
  const child = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "pipe" });
  const text = await new Response(child.stdout).text();
  await child.exited;
  const { out, fetch, xhr } = JSON.parse(text);
  expect([fetch, xhr]).toEqual(["undefined", "undefined"]);
  return out;
}

// What sucrase makes of `const [n, setN] = useState(2); <Card title="Sum"><Stat value={n * 2} /><Button onPress={() => setN(5)} /></Card>`.
const CODE = `function Card$() { const [n, setN] = useState(2); return h(Fragment, null, h(Card, { title: "Sum" }, h(Stat, { value: n * 2 }), h(Button, { label: "Five", onPress: () => setN(5) }), h(Mystery, null))); }`;

test("a card's program answers with a tree of the closed list, its functions as handles, and redraws on a gesture", async () => {
  const names = JSON.stringify(cardNames("<Card><Stat/><Button/><Mystery/></Card>"));
  const out = await host(`__start(${JSON.stringify(CODE)}, ${names}); __call(0, []);`);
  expect(out[0]).toEqual({
    kind: "tree",
    tree: {
      type: "Fragment",
      props: {},
      children: [
        {
          type: "Card",
          props: { title: "Sum" },
          children: [
            { type: "Stat", props: { value: 4 }, children: [] },
            { type: "Button", props: { label: "Five", onPress: { $handle: 0 } }, children: [] },
            { type: "Mystery", props: {}, children: [] },
          ],
        },
      ],
    },
  });
  const redrawn = out.find(
    (message, index) => index > 0 && (message as { kind: string }).kind === "tree",
  );
  expect(JSON.stringify(redrawn)).toContain('"value":10');
  expect(out.at(-1)).toEqual({ kind: "idle" });
});

test("a program that throws is an error, not a tree", async () => {
  const out = await host(`__start("function Card$() { throw new Error('boom'); }", []);`);
  expect(out).toEqual([{ kind: "error", message: "boom" }]);
});

test("a card's body becomes one function; one without markup is refused", () => {
  expect(cardProgram("const a = 1;\n<Card />")).toBe(
    "function Card$() {\nconst a = 1;\n\nreturn (<>\n<Card />\n</>);\n}",
  );
  expect(() => cardProgram("const a = 1;")).toThrow("This card has no content");
  expect(cardNames("<Card><Mystery/></Card>")).toContain("Mystery");
});
