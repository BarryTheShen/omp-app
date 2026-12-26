import { describe, expect, test } from "bun:test";
import * as web from "../../ui/src/folders/browse";
import * as qt from "../qml/folder.mjs";
import { folderName, homeOf, shownFolder, typedFolder } from "../qml/folder.mjs";

const home = "/home/me";

describe("folders", () => {
  test("a typed path opens that folder, without its trailing separator; ~ is the home folder once it is known", () => {
    expect(typedFolder("  /srv/project/ ", home)).toEqual({ ok: true, folder: "/srv/project" });
    expect(typedFolder("~/code/app", home)).toEqual({ ok: true, folder: "/home/me/code/app" });
    expect(typedFolder("~", home)).toEqual({ ok: true, folder: "/home/me" });
    expect(typedFolder("~/code", null)).toEqual({
      ok: false,
      message: "~ is not known here. Type the full path, for example /home/you/project.",
    });
  });

  test("an empty or relative path says what to type instead", () => {
    expect(typedFolder("   ", home)).toEqual({ ok: false, message: "Type a folder path." });
    expect(typedFolder("code/app", home)).toEqual({
      ok: false,
      message: "Type the full path to the folder, for example /home/you/project.",
    });
    expect(typedFolder("~other/app", home).ok).toBe(false);
  });

  test("absolute POSIX and Windows paths keep their root separator", () => {
    expect(typedFolder("///", null)).toEqual({ ok: true, folder: "/" });
    expect(typedFolder("D:\\\\", null)).toEqual({ ok: true, folder: "D:\\" });
    expect(typedFolder("c:/code/\\", null)).toEqual({ ok: true, folder: "c:/code" });
    expect(typedFolder("C:code", null).ok).toBe(false);
    expect(typedFolder("\\code", null).ok).toBe(false);
  });

  test("the sidebar names a folder by its last part, and the home folder ~", () => {
    expect(folderName("/home/me/code", home)).toBe("code");
    expect(folderName(home, home)).toBe("~");
    expect(folderName("/", home)).toBe("/");
  });

  test("a folder inside the home folder shows from ~; one outside, or with the home unknown, in full", () => {
    expect(shownFolder("/home/me/code/app", home)).toBe("~/code/app");
    expect(shownFolder(home, home)).toBe("~");
    expect(shownFolder("/home/meow/app", home)).toBe("/home/meow/app");
    expect(shownFolder("/srv/app", home)).toBe("/srv/app");
    expect(shownFolder("/home/me/app", null)).toBe("/home/me/app");
  });

  test("the home folder follows from how the server shows a folder", () => {
    expect(homeOf("/home/me/code", "~/code")).toBe("/home/me");
    expect(homeOf("/home/me", "~")).toBe("/home/me");
    expect(homeOf("/srv/app", "/srv/app")).toBeNull();
    expect(homeOf("/data/me/code", "~/elsewhere")).toBeNull();
  });
});

describe("walking to a folder, as the web's", () => {
  const folders = ["/", "/srv", "/srv/app", home, "/home/me/code", "C:\\", "C:\\work", "C:\\work\\app"];

  test("in, up and the way there", () => {
    for (const folder of folders)
      for (const its of [home, "C:\\work", null]) {
        expect(qt.inside(folder, "a b")).toBe(web.inside(folder as never, "a b"));
        expect(qt.above(folder)).toBe(web.above(folder as never) as never);
        expect(qt.wayTo(folder, its)).toEqual(web.wayTo(folder as never, its as never) as never);
      }
  });

  test("what is typed: a path's folder so far, or part of a name, and what Open opens", () => {
    const names = ["app", "app-web", "docs"];
    const typed = ["", " we", "~", "~/co", "/srv/", "/sr", "C:\\work\\a", "DO", "app", "~/other/", "a", "code/app"];
    for (const text of typed)
      for (const its of [home, null]) {
        const at = "/home/me/code" as never;
        expect(qt.readTyped(text, at, its)).toEqual(web.readTyped(text, at, its as never) as never);
        expect(qt.opened(text, at, its, names)).toEqual(web.opened(text, at, its as never, names) as never);
      }
  });

  test("only folders are listed, those that begin with a dot last", () => {
    const entries = [".omp", "app", "a.txt"].map((name) => ({
      name,
      kind: name === "a.txt" ? "file" : "directory",
    }));
    expect(qt.folderNames(entries)).toEqual(["app", ".omp"]);
    expect(qt.fitting(["App", "web"], "ap")).toEqual(["App"]);
  });
});
