import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, symlink, truncate, utimes, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type {
  FolderPath,
  WorkspacePagesId,
  WorkspacePagesResult,
  WorkspaceRelativePath,
} from "@omp-app/contracts";
import { zipOf } from "../../../../test/fixtures/zip";
import { whyNoWall } from "../../../agents/wall/check";
import { removeTree } from "../fs/remove-tree";
import { PAGES_KEPT_BYTES, PAGES_KEPT_MS, WorkspacePages } from "./pages";

/** Stand-ins for LibreOffice and, where there is none, for bubblewrap (`test/fixtures/office`). */
const STAND_INS = resolve(import.meta.dir, "../../../../test/fixtures/office");
const OFFICE = join(STAND_INS, "program/soffice");
const PATH = process.env.PATH ?? "";
/** What starts a program with limits is on every Linux. */
const linux = process.platform === "linux" ? test : test.skip;
/** Behind the real wall. */
const walled = (await whyNoWall()) === null ? test : test.skip;
/** With the real LibreOffice: only where the variable names it. */
const real = process.env.OMP_APP_OFFICE === undefined ? test.skip : walled;

let scratch: string;
let folder: FolderPath;
let data: string;
let count = 0;
const at = (text: string) => text as WorkspaceRelativePath;

beforeAll(async () => {
  // Not under the system's temporary folder, which is another one behind the wall.
  const root = resolve(import.meta.dir, "../../../../../../.data");
  await mkdir(root, { recursive: true });
  scratch = await mkdtemp(join(root, "pages-"));
});
beforeEach(async () => {
  const own = join(scratch, String(count++));
  folder = join(own, "folder") as FolderPath;
  data = join(own, "data");
  await mkdir(folder, { recursive: true });
});
afterAll(() => removeTree(scratch));

/** The maker of pages over this test's data; `made` says how each file it worked on went. */
function maker(env: Readonly<Record<string, string>>, within?: number) {
  const made: string[] = [];
  const pages = new WorkspacePages({
    dataDir: data,
    env: { PATH, ...env },
    now: Date.now,
    log: (_event, { how = "" }) => made.push(how),
    within,
  });
  return { pages, made };
}
/** With both stand-ins: what does not need the wall is tested on any Linux. */
const standIn = (within?: number) =>
  maker({ PATH: `${STAND_INS}:${PATH}`, OMP_APP_OFFICE: OFFICE }, within);

async function textOf(pages: WorkspacePages, result: WorkspacePagesResult): Promise<string> {
  if (result.state !== "ready") throw new Error(JSON.stringify(result));
  const { bytes } = await pages.read({ pages: result.pages, offset: 0, length: 512 * 1024 });
  return Buffer.from(bytes, "base64").toString("latin1");
}
const codeOf = (call: Promise<unknown>) =>
  call.then(
    () => "none",
    (failure) => (failure as { appError?: { code?: string } }).appError?.code,
  );

describe("the pages of an Office file", () => {
  linux(
    "two devices that ask at once get the same pages, made once; later they are there",
    async () => {
      await writeFile(join(folder, "letter.docx"), "slow");
      const { pages, made } = standIn();
      const args = { folder, path: at("letter.docx") };
      const [first, second] = await Promise.all([pages.of(args), pages.of(args)]);
      expect(first).toMatchObject({ state: "ready" });
      expect(second).toEqual(first);
      expect(await pages.of(args)).toEqual(first);
      expect(made).toEqual(["ready"]);
      expect(await textOf(pages, first)).toStartWith("%PDF-1.4");
      await writeFile(join(folder, "letter.docx"), "changed");
      expect(await pages.of(args)).not.toEqual(first);
      expect(made).toEqual(["ready", "ready"]);
      // What it took to make them is gone.
      expect(await readdir(join(data, "pages-making"))).toEqual([]);
    },
  );

  linux(
    "a workbook is one page a sheet, and more where a sheet is longer than a page may be",
    async () => {
      await writeFile(join(folder, "small.xlsx"), "sheets");
      await writeFile(join(folder, "long.ods"), "tall");
      const { pages } = standIn();
      const sheets = await textOf(pages, await pages.of({ folder, path: at("small.xlsx") }));
      expect(sheets).toContain("/Outlines");
      // The same bytes under another ending are another file to LibreOffice.
      await writeFile(join(folder, "small.docx"), "sheets");
      const words = await textOf(pages, await pages.of({ folder, path: at("small.docx") }));
      expect(words).not.toContain("/Outlines");
      const long = await textOf(pages, await pages.of({ folder, path: at("long.ods") }));
      expect(long).toBe(sheets);
    },
  );

  linux("says why there are none: unreadable, too long, too large, no program", async () => {
    await writeFile(join(folder, "broken.doc"), "broken");
    await writeFile(join(folder, "text.odt"), "text");
    await writeFile(join(folder, "link.odt"), "link");
    await writeFile(join(folder, "endless.pptx"), "endless");
    await writeFile(join(folder, "large.rtf"), "");
    await truncate(join(folder, "large.rtf"), 50 * 1024 * 1024 + 1);
    const { pages } = standIn(700);
    const reasonOf = async (path: string) => pages.of({ folder, path: at(path) });
    const unreadable = { state: "failed", reason: "unreadable" } as const;
    expect(await reasonOf("broken.doc")).toEqual(unreadable);
    // It left something else than a PDF, or a link to a file of the computer.
    expect(await reasonOf("text.odt")).toEqual(unreadable);
    expect(await reasonOf("link.odt")).toEqual(unreadable);
    expect(await reasonOf("endless.pptx")).toEqual({ state: "failed", reason: "too_long" });
    expect(await reasonOf("large.rtf")).toEqual({ state: "failed", reason: "too_large" });
    const nowhere = join(scratch, "nowhere/program/soffice");
    expect(
      await maker({ OMP_APP_OFFICE: nowhere }).pages.of({ folder, path: at("broken.doc") }),
    ).toEqual({ state: "missing", program: "office" });
    expect(
      await maker({ PATH: scratch, OMP_APP_OFFICE: OFFICE }).pages.of({
        folder,
        path: at("broken.doc"),
      }),
    ).toEqual({ state: "missing", program: "wall" });
  });

  linux("only an Office file, and only one of the folder", async () => {
    await writeFile(join(scratch, "outside.docx"), "not yours");
    await symlink(join(scratch, "outside.docx"), join(folder, "link.docx"));
    await writeFile(join(folder, "notes.txt"), "notes");
    const { pages } = standIn();
    expect(await codeOf(pages.of({ folder, path: at("link.docx") }))).toBe("permission");
    expect(await codeOf(pages.of({ folder, path: at("notes.txt") }))).toBe("invalid_args");
    expect(
      await codeOf(
        pages.read({
          pages: `${"0".repeat(64)}-00000000` as WorkspacePagesId,
          offset: 0,
          length: 9,
        }),
      ),
    ).toBe("not_found");
  });

  linux(
    "kept pages go after 30 days, and the ones not looked at for longest when there are too many",
    async () => {
      const kept = join(data, "pages");
      await mkdir(kept, { recursive: true });
      const names = ["now", "before", "long-ago", "past"];
      const ages = [0, 1000, 2000, PAGES_KEPT_MS + 1000];
      for (const [index, name] of names.entries()) {
        await writeFile(join(kept, name), "");
        await truncate(join(kept, name), PAGES_KEPT_BYTES / 2.5);
        const then = new Date(Date.now() - (ages[index] ?? 0));
        await utimes(join(kept, name), then, then);
      }
      await standIn().pages.sweep();
      expect((await readdir(kept)).sort()).toEqual(["before", "now"]);
    },
  );

  walled("the program sees the one file, under a name of the app's, and nothing else", async () => {
    const heard: string[] = [];
    const elsewhere = Bun.serve({
      port: 0,
      fetch: ({ url }) => {
        heard.push(url);
        return new Response();
      },
    });
    await writeFile(join(folder, "secret.txt"), "not for it");
    const name = "$(touch taken) --convert-to 'x' \"q\".docx";
    const script = `run
ls /in /home /etc 2>&1
cat "${folder}/secret.txt"
echo changed > /in/source.docx
echo reach > /dev/tcp/127.0.0.1/${elsewhere.port} && echo reached
tr '\\0' ' ' < /proc/$PPID/cmdline
env
`;
    await writeFile(join(folder, name), script);
    const { pages } = maker({ OMP_APP_OFFICE: OFFICE, SECRET_TOKEN: "s3cret" });
    const said = await textOf(pages, await pages.of({ folder, path: at(name) }));
    await elsewhere.stop(true);
    expect(said).toContain("/in:\nsource.docx\n");
    // The way to the stand-in itself is all there is of the disk's other folders.
    expect(said).toMatch(/\/etc:\n(?:(?:alternatives|fonts|ld\.so\.cache|libreoffice)\n)+/);
    expect(said).toMatch(/secret\.txt: No such file or directory/);
    expect(said).not.toContain("not for it");
    expect(said).toMatch(/source\.docx: Read-only file system/);
    expect(said).toMatch(/Connection refused/);
    expect(said).not.toContain("reached");
    expect(heard).toEqual([]);
    expect(said).toContain("--outdir /out /in/source.docx");
    expect(said).not.toContain("taken");
    expect(said).not.toContain("s3cret");
    expect(await readdir(folder)).toEqual(expect.arrayContaining([name, "secret.txt"]));
    expect(await readdir(folder)).toHaveLength(2);
  });

  walled("it ends with its time, and all it started with it", async () => {
    // A number no other program has.
    const seconds = `600.${process.pid}`;
    await writeFile(
      join(folder, "endless.odp"),
      `run\nsetsid sleep ${seconds} &\nsleep ${seconds}\n`,
    );
    const { pages } = maker({ OMP_APP_OFFICE: OFFICE }, 800);
    const running = async () =>
      (await Bun.$`pgrep -f ${`sleep ${seconds}`}`.nothrow().quiet()).stdout.toString().trim();
    const asked = pages.of({ folder, path: at("endless.odp") });
    await Bun.sleep(500);
    expect(await running()).not.toBe("");
    expect(await asked).toEqual({ state: "failed", reason: "too_long" });
    for (let tries = 0; tries < 40 && (await running()) !== ""; tries += 1) await Bun.sleep(50);
    expect(await running()).toBe("");
  });
});

describe("with the real LibreOffice", () => {
  const office = () =>
    maker({
      OMP_APP_OFFICE: process.env.OMP_APP_OFFICE ?? "",
      ...(process.env.OMP_APP_FONTS === undefined
        ? {}
        : { OMP_APP_FONTS: process.env.OMP_APP_FONTS }),
    }).pages;

  real(
    "a letter that names a picture elsewhere becomes pages, and nobody is asked for the picture",
    async () => {
      const heard: string[] = [];
      const elsewhere = Bun.serve({
        port: 0,
        fetch: ({ url }) => {
          heard.push(url);
          return new Response();
        },
      });
      const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
      const office2006 = "http://schemas.openxmlformats.org/officeDocument/2006";
      const drawing = "http://schemas.openxmlformats.org/drawingml/2006";
      const packages = "http://schemas.openxmlformats.org/package/2006";
      await writeFile(
        join(folder, "letter.docx"),
        zipOf([
          [
            "[Content_Types].xml",
            `<Types xmlns="${packages}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
          ],
          [
            "_rels/.rels",
            `<Relationships xmlns="${packages}/relationships"><Relationship Id="a" Type="${office2006}/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
          ],
          [
            "word/_rels/document.xml.rels",
            `<Relationships xmlns="${packages}/relationships"><Relationship Id="p" Type="${office2006}/relationships/image" TargetMode="External" Target="${elsewhere.url}picture.png"/></Relationships>`,
          ],
          [
            "word/document.xml",
            `<w:document xmlns:w="${word}"><w:body><w:p><w:r><w:t>Dear reader</w:t></w:r></w:p><w:p><w:r><w:drawing><wp:inline xmlns:wp="${drawing}/wordprocessingDrawing"><wp:extent cx="914400" cy="914400"/><wp:docPr id="1" name="p"/><a:graphic xmlns:a="${drawing}/main"><a:graphicData uri="${drawing}/picture"><pic:pic xmlns:pic="${drawing}/picture"><pic:nvPicPr><pic:cNvPr id="1" name="p"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip xmlns:r="${office2006}/relationships" r:link="p"/></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:body></w:document>`,
          ],
        ]),
      );
      const pages = office();
      expect(await textOf(pages, await pages.of({ folder, path: at("letter.docx") }))).toStartWith(
        "%PDF-",
      );
      await elsewhere.stop(true);
      expect(heard).toEqual([]);
    },
    60_000,
  );

  real(
    "a macro that writes as the document opens does not run",
    async () => {
      const oasis = "urn:oasis:names:tc:opendocument:xmlns";
      const library = `xmlns:library="http://openoffice.org/2000/library"`;
      const files = [
        ["mimetype", "application/vnd.oasis.opendocument.text"],
        [
          "content.xml",
          `<office:document-content xmlns:office="${oasis}:office:1.0" xmlns:text="${oasis}:text:1.0" xmlns:script="${oasis}:script:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dom="http://www.w3.org/2001/xml-events" office:version="1.3"><office:scripts><office:event-listeners><script:event-listener script:language="ooo:script" script:event-name="dom:load" xlink:href="vnd.sun.star.script:Standard.Module1.Main?language=Basic&amp;location=document" xlink:type="simple"/></office:event-listeners></office:scripts><office:body><office:text><text:p>A letter</text:p></office:text></office:body></office:document-content>`,
        ],
        [
          "Basic/Standard/Module1.xml",
          `<script:module xmlns:script="http://openoffice.org/2000/script" script:name="Module1" script:language="StarBasic">Sub Main\n  Open "/out/source.pdf" For Output As #1\n  Print #1, "%PDF-ran"\n  Close #1\n  Stop\nEnd Sub</script:module>`,
        ],
        [
          "Basic/Standard/script-lb.xml",
          `<library:library ${library} library:name="Standard" library:readonly="false" library:passwordprotected="false"><library:element library:name="Module1"/></library:library>`,
        ],
        [
          "Basic/script-lc.xml",
          `<library:libraries ${library}><library:library library:name="Standard" library:link="false"/></library:libraries>`,
        ],
      ] as const;
      const listed = files.slice(1).map(([name]) => name);
      const manifest = `<manifest:manifest xmlns:manifest="${oasis}:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="${files[0][1]}"/>${listed.map((name) => `<manifest:file-entry manifest:full-path="${name}" manifest:media-type="text/xml"/>`).join("")}</manifest:manifest>`;
      await writeFile(
        join(folder, "macro.odt"),
        zipOf([...files, ["META-INF/manifest.xml", manifest]]),
      );
      const pages = office();
      const said = await textOf(pages, await pages.of({ folder, path: at("macro.odt") }));
      expect(said).toStartWith("%PDF-1");
      expect(said).not.toContain("%PDF-ran");
    },
    60_000,
  );

  real(
    "each picture of a TIFF is a page, and a file of another kind by that name is not read as text",
    async () => {
      // Two pictures of 8 by 8 grey points: what each is, then its points.
      const words = [0x4949, 42, 8, 0];
      for (const [at, next] of [
        [8, 186],
        [186, 0],
      ] as const) {
        const tags = [
          ...[256, 3, 1, 8, 257, 3, 1, 8, 258, 3, 1, 8, 259, 3, 1, 1, 262, 3, 1, 1],
          ...[273, 4, 1, at + 114, 277, 3, 1, 1, 278, 3, 1, 8, 279, 4, 1, 64],
        ];
        words.push(9);
        for (let tag = 0; tag < tags.length; tag += 4)
          words.push(...tags.slice(tag, tag + 2), 1, 0, tags[tag + 3] ?? 0, 0);
        words.push(next, 0, ...Array<number>(32).fill(0x80ff));
      }
      await writeFile(join(folder, "scan.tif"), new Uint8Array(Uint16Array.from(words).buffer));
      await writeFile(join(folder, "photo.tiff"), "\0\0\0\x18ftypheic");
      const pages = office();
      const said = await textOf(pages, await pages.of({ folder, path: at("scan.tif") }));
      expect(said.match(/\/MediaBox/g)).toHaveLength(2);
      expect(await pages.of({ folder, path: at("photo.tiff") })).toEqual({
        state: "failed",
        reason: "unreadable",
      });
    },
    60_000,
  );

  real(
    "a workbook's sheets are pages with their names; an empty file and a broken one are told",
    async () => {
      const oasis = "urn:oasis:names:tc:opendocument:xmlns";
      const sheet = (name: string) =>
        `<table:table table:name="${name}"><table:table-row><table:table-cell office:value-type="string"><text:p>${name}</text:p></table:table-cell></table:table-row></table:table>`;
      await writeFile(
        join(folder, "sheets.ods"),
        `<?xml version="1.0"?><office:document xmlns:office="${oasis}:office:1.0" xmlns:text="${oasis}:text:1.0" xmlns:table="${oasis}:table:1.0" office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.spreadsheet"><office:body><office:spreadsheet>${sheet("First")}${sheet("数据")}</office:spreadsheet></office:body></office:document>`,
      );
      await writeFile(join(folder, "empty.docx"), "");
      await writeFile(join(folder, "broken.docx"), Buffer.from("PK\x03\x04 cut off", "latin1"));
      const pages = office();
      const said = await textOf(pages, await pages.of({ folder, path: at("sheets.ods") }));
      expect(said).toContain("/Title<FEFF00460069007200730074>");
      expect(said).toContain("/Title<FEFF6570636E>");
      // LibreOffice takes a file of 0 bytes for an empty letter.
      expect(await pages.of({ folder, path: at("empty.docx") })).toMatchObject({ state: "ready" });
      expect(await pages.of({ folder, path: at("broken.docx") })).toEqual({
        state: "failed",
        reason: "unreadable",
      });
    },
    60_000,
  );
});
