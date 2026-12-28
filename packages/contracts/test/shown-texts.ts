import { parse } from "@babel/parser";

/** A text of the code as its reader sees it: `{}` stands for a template's values and for what an element holds. */
export interface ShownText {
  readonly line: number;
  readonly text: string;
  /** The field or attribute it stands in, where it does. */
  readonly field?: string;
}

interface Node {
  readonly type: string;
  readonly loc: { readonly start: { readonly line: number } };
  readonly [part: string]: unknown;
}

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof (value as Node).type === "string";

/** Fields and attributes that are shown: a single word in one of them is a text, too. */
const SHOWN =
  /^(aria-label|title|label|placeholder|alt|heading|text|body|header|about|description|subtitle|name|detail)$/;

function fieldOf(parent: Node | null): string | undefined {
  if (parent?.type !== "JSXAttribute" && parent?.type !== "ObjectProperty") return undefined;
  const { name, value } = (parent.type === "JSXAttribute" ? parent.name : parent.key) as Node;
  return String(name ?? value ?? "");
}

/** What stands in the source for a value or a comment, and no text of its own. */
const APART = new Set(["loc", "extra", "leadingComments", "innerComments", "trailingComments"]);

/** What an element's children read as, or null where it has no text of its own. */
function inElement(children: readonly Node[]): string | null {
  if (!children.some((child) => child.type === "JSXText" && /\S/.test(String(child.value))))
    return null;
  return children
    .map((child) => {
      if (child.type === "JSXText") return String(child.value);
      const held = child.expression as Node | undefined;
      return held?.type === "StringLiteral" ? String(held.value) : "{}";
    })
    .join("");
}

const inTemplate = (node: Node): string =>
  (node.quasis as readonly Node[])
    .map((part) => {
      const { cooked, raw } = part.value as { cooked: string | null; raw: string };
      return cooked ?? raw;
    })
    .join("{}");

/**
 * The texts of a TypeScript file that a person can come to read: those with a space in them, a single word in a field that
 * is shown, and one alone between tags. Imports, types and comments are passed over; a key or a path is no text.
 */
export function shownTexts(file: string, code: string): readonly ShownText[] {
  const texts: ShownText[] = [];
  const add = (node: Node, words: string, field: string | undefined, single = false): void => {
    const text = words.replace(/\s+/g, " ").trim();
    if (text === "" || !(single || text.includes(" ") || SHOWN.test(field ?? ""))) return;
    texts.push({ line: node.loc.start.line, text, ...(field === undefined ? {} : { field }) });
  };
  const visit = (node: Node, parent: Node | null): void => {
    if (/^(ImportDeclaration|ExportAllDeclaration|TSLiteralType)$/.test(node.type)) return;
    if (node.type === "JSXElement" || node.type === "JSXFragment") {
      const text = inElement(node.children as readonly Node[]);
      if (text !== null) add(node, text, undefined, true);
    } else if (node.type === "StringLiteral") add(node, String(node.value), fieldOf(parent));
    else if (node.type === "TemplateLiteral") add(node, inTemplate(node), fieldOf(parent));
    for (const [part, held] of Object.entries(node)) {
      if (APART.has(part)) continue;
      for (const child of Array.isArray(held) ? held : [held])
        if (isNode(child)) visit(child, node);
    }
  };
  const { program } = parse(code, {
    sourceType: "module",
    plugins: file.endsWith("x") ? ["typescript", "jsx"] : ["typescript"],
  });
  visit(program as unknown as Node, null);
  return texts;
}
