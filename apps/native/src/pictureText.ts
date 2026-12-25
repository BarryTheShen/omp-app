/**
 * Pictures in a reply's, a thread's or a note's Markdown, by the web app's rule (`Markdown.tsx`): an address somewhere
 * else is a link and never fetched by itself. A reply is shown with omp's Hide Secrets values filled in, so an address
 * holding a placeholder would hand the secret to that server with no tap. A picture of the chat's own folder on a line
 * of its own is drawn (`PictureView`), over the app's own connection; one inside a sentence, a list or a table is a link
 * to the file.
 */
import { isFileHref } from "../../ui/src/vendor/collab-web/components/transcript/fileHref";

/** A picture a line of the text is made of. */
export interface TextPicture {
  readonly href: string;
  readonly alt: string;
}

const PICTURE = String.raw`!\[([^\]\n]*)\]\((<[^>\n]+>|[^()\s]+)((?:\s+"[^"\n]*")?)\)`;
/** The kinds iOS draws. */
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

/** `text` with a link in the place of each picture. */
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
