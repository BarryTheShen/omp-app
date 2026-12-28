/**
 * Pictures in a reply's, a thread's or a note's Markdown, for the web app and the phone. An address somewhere else is a
 * link and never fetched by itself: a reply is shown with omp's Hide Secrets values filled in, so one holding a
 * placeholder would hand the secret to that server with no click. A picture of the chat's own folder on a line of its own
 * is drawn (the web's `links/TextPicture.tsx`, the phone's `PictureView.tsx`), over the app's own connection; one inside
 * a sentence, a list or a table is a link to the file.
 */
import { isFileHref } from "./fileHref";

/** A picture a line of the text is made of. */
export interface TextPicture {
  readonly href: string;
  readonly alt: string;
}

const PICTURE = String.raw`!\[([^\]\n]*)\]\((<[^>\n]+>|[^()\s]+)((?:\s+"[^"\n]*")?)\)`;
/** The kinds that are drawn. */
const DRAWN = /\.(png|jpe?g|gif|webp|heic|heif|bmp|avif)$/i;
const plain = (href: string): string => (href.startsWith("<") ? href.slice(1, -1) : href);

/** The pictures of a line that is nothing but pictures of the folder's own; null for any other line. */
export function picturesOn(line: string): readonly TextPicture[] | null {
  if (!/^ {0,3}!\[/.test(line)) return null;
  const each = new RegExp(PICTURE, "g");
  if (line.replace(each, "").trim() !== "") return null;
  const found = [...line.matchAll(each)].map(([, alt = "", href = ""]) => ({
    href: plain(href),
    alt: alt.trim(),
  }));
  return found.every(({ href }) => isFileHref(href) && DRAWN.test(href)) ? found : null;
}

const FENCE = /^\s*(?:```|~~~)/;

/** A run of Markdown cut at its lines of pictures; what stands in a code block is code. */
export function cutPictures(
  text: string,
): ({ readonly kind: "text"; readonly text: string } | ({ readonly kind: "picture" } & TextPicture))[] {
  if (!text.includes("![")) return [{ kind: "text", text }];
  const parts: ReturnType<typeof cutPictures> = [];
  let run: string[] = [];
  const endRun = (): void => {
    if (run.some((line) => line.trim() !== "")) parts.push({ kind: "text", text: run.join("\n") });
    run = [];
  };
  let inCode = false;
  for (const line of text.split("\n")) {
    if (FENCE.test(line)) inCode = !inCode;
    const pictures = inCode ? null : picturesOn(line);
    if (pictures === null) {
      run.push(line);
      continue;
    }
    endRun();
    for (const picture of pictures) parts.push({ kind: "picture", ...picture });
  }
  endRun();
  return parts;
}

/** A line that names the address of links by reference (`[1]: https://example.com "Title"`), and nothing else. */
const ADDRESS =
  /^ {0,3}\[[^\]\n]+\]:[ \t]*(?:<[^<>\n]*>|[^\s<]\S*)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?[ \t]*$/;

/**
 * What stands before each run of a text that is cut (at its figures, its pictures), as each is read by itself: the
 * addresses the text names. They draw nothing, and a link by reference (`[words][1]`) finds its own, which mostly stands
 * at the text's end.
 */
export function addressesOf(text: string): string {
  if (!text.includes("]:")) return "";
  let inCode = false;
  const named = text.split("\n").filter((line) => {
    if (FENCE.test(line)) inCode = !inCode;
    return !inCode && ADDRESS.test(line);
  });
  return named.length === 0 ? "" : `${named.join("\n")}\n\n`;
}

/** Code, kept as it is; a picture that is itself a link; a picture. */
const CODE_OR_PICTURE = new RegExp(
  [
    String.raw`^ {0,3}(\`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\1[^\n]*(?=\n|$(?![\s\S]))|$(?![\s\S]))`,
    String.raw`(\`+)[\s\S]*?\2`,
    String.raw`\[!\[([^\]\n]*)\]\([^)\n]*\)\](?=\()`,
    PICTURE,
  ].join("|"),
  "gm",
);

const named = (alt: string): string => (alt.trim() === "" ? "Image" : `Image: ${alt}`);

/** `text` with a link in the place of each picture, for the phone, whose text library would fetch them. */
export function picturesAsLinks(text: string): string {
  if (!text.includes("![")) return text;
  return text.replace(
    CODE_OR_PICTURE,
    (whole: string, _fence, _ticks, linked?: string, alt?: string, href?: string, title = "") => {
      if (linked !== undefined) return `[${named(linked)}]`;
      return href === undefined ? whole : `[${named(alt ?? "")}](${href}${title})`;
    },
  );
}
