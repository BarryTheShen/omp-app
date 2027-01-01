/**
 * A page of a real Chrome as the person has it before them, for tests of the bar (`bars.ts`): what it shows, which only
 * the browser's own tools can look into, and the person's mouse. Its connection is one the app knows nothing of.
 */
import type { CdpConnection } from "./cdp";

interface Node {
  readonly nodeId: number;
  readonly nodeName: string;
  readonly nodeValue?: string;
  readonly attributes?: readonly string[];
  readonly children?: readonly Node[];
  readonly shadowRoots?: readonly Node[];
}

interface Point {
  readonly x: number;
  readonly y: number;
}

export async function until(what: string, is: () => boolean | Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 100; tries += 1) {
    if (await is()) return;
    await Bun.sleep(50);
  }
  throw new Error(`never: ${what}`);
}

export type PersonsPage = Awaited<ReturnType<typeof personsPage>>;

/** The page in the tab `targetId` is Chrome's own name for. */
export async function personsPage(person: CdpConnection, targetId: string) {
  const { sessionId } = await person.send<{ sessionId: string }>("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  const send = <T>(method: string, params: Record<string, unknown> = {}) =>
    person.send<T>(method, params, sessionId);
  await send("Page.enable");
  const evaluate = async <T>(expression: string): Promise<T> => {
    const { result } = await send<{ result: { value: T } }>("Runtime.evaluate", {
      expression,
      returnByValue: true,
    });
    return result.value;
  };
  /** The bar's texts, and where each is. */
  const bar = async (): Promise<Map<string, Point>> => {
    const { root } = await send<{ root: Node }>("DOM.getDocument", { depth: -1, pierce: true });
    const found = new Map<string, Point>();
    const walk = async (node: Node, within: boolean): Promise<void> => {
      const host = node.attributes?.includes("popover") ?? false;
      for (const child of [...(node.shadowRoots ?? []), ...(node.children ?? [])]) {
        if (within && child.nodeName === "#text" && node.nodeName === "DIV") {
          const { model } = await send<{ model: { content: number[] } }>("DOM.getBoxModel", {
            nodeId: node.nodeId,
          });
          const [x = 0, y = 0, , , right = 0, bottom = 0] = model.content;
          found.set(child.nodeValue ?? "", { x: (x + right) / 2, y: (y + bottom) / 2 });
        }
        await walk(child, within || host);
      }
    };
    // It changes while it is read.
    await walk(root, false).catch(() => undefined);
    return found;
  };
  /** Where the bar has this text, once it has. */
  const shows = async (text: string): Promise<Point> => {
    const seen = new Set<string>();
    for (let tries = 0; tries < 60; tries += 1) {
      const now = await bar();
      const at = now.get(text);
      if (at !== undefined) return at;
      for (const each of now.keys()) seen.add(each);
      await Bun.sleep(50);
    }
    throw new Error(`the bar never showed “${text}”, but ${[...seen].join(", ")}`);
  };
  const mouse = (type: string, { x, y }: Point, more: Record<string, unknown> = {}) =>
    send("Input.dispatchMouseEvent", { type, x, y, ...more });
  const press = async (at: Point): Promise<void> => {
    const left = { button: "left", clickCount: 1 };
    await mouse("mouseMoved", at);
    await mouse("mousePressed", at, left);
    await mouse("mouseReleased", at, left);
  };
  return { send, evaluate, bar, shows, mouse, press };
}
