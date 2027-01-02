import { FolderPath, type WorkspaceEntry } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import { above, folderNames, inside, opened, readTyped, wayTo } from "./browse";

const path = (text: string): FolderPath => FolderPath.parse(text);
const home = path("/home/me");
const at = path("/home/me/code");

describe("walking to a folder", () => {
  test("in, up and the way there, from the home folder or the top", () => {
    expect(inside(at, "app")).toBe("/home/me/code/app");
    expect(inside(path("/"), "srv")).toBe("/srv");
    expect(above(at)).toBe("/home/me");
    expect(above(path("/srv"))).toBe("/");
    expect(above(path("/"))).toBeNull();
    expect(wayTo(at, home).map(({ name }) => name)).toEqual(["~", "code"]);
    expect(wayTo(path("/srv/app"), home)).toEqual([
      { name: "/", folder: "/" },
      { name: "srv", folder: "/srv" },
      { name: "app", folder: "/srv/app" },
    ]);
  });

  test("a Windows server's folders", () => {
    const project = path("C:\\work\\app");
    expect(inside(project, "src")).toBe("C:\\work\\app\\src");
    expect(inside(path("C:\\"), "work")).toBe("C:\\work");
    expect(above(project)).toBe("C:\\work");
    expect(above(path("C:\\work"))).toBe("C:\\");
    expect(above(path("C:\\"))).toBeNull();
    expect(wayTo(project, path("C:\\work")).map(({ name }) => name)).toEqual(["~", "app"]);
    expect(readTyped("C:\\work\\a", at, null)).toEqual({
      path: true,
      folder: "C:\\work",
      part: "a",
    });
  });

  test("only folders are listed, those that begin with a dot last", () => {
    const entry = (name: string, kind: WorkspaceEntry["kind"]): WorkspaceEntry => ({
      name,
      kind,
      size: 0,
      modifiedMs: 0,
      ignored: false,
    });
    expect(
      folderNames([
        entry(".omp", "directory"),
        entry("app", "directory"),
        entry("web", "directory"),
        entry("a.txt", "file"),
      ]),
    ).toEqual(["app", "web", ".omp"]);
  });

  test("a path being typed lists the folder it is in so far; other words are part of a name here", () => {
    expect(readTyped("", at, home)).toEqual({ path: false, folder: at, part: "" });
    expect(readTyped(" we", at, home)).toEqual({ path: false, folder: at, part: "we" });
    expect(readTyped("~", at, home)).toEqual({ path: true, folder: home, part: "" });
    expect(readTyped("~/co", at, home)).toEqual({ path: true, folder: home, part: "co" });
    expect(readTyped("/srv/", at, home)).toEqual({ path: true, folder: "/srv", part: "" });
    expect(readTyped("/sr", at, home)).toEqual({ path: true, folder: "/", part: "sr" });
    // Its home is not known: nothing else to list than the folder shown.
    expect(readTyped("~/co", at, null)).toEqual({ path: true, folder: at, part: "" });
  });

  test("Open opens the folder shown, the path typed, or the one folder a part of a name fits", () => {
    const names = ["app", "app-web", "docs"];
    const open = (typed: string) => {
      const target = opened(typed, at, home, names);
      return target.ok ? target.folder : target.message;
    };
    expect(open("")).toBe("/home/me/code");
    expect(open("DO")).toBe("/home/me/code/docs");
    // Its whole name, though another has it in it too.
    expect(open("app")).toBe("/home/me/code/app");
    expect(open("~/other/")).toBe("/home/me/other");
    expect(open("a")).toBe("Enter the full path to the folder, for example /home/you/project.");
    expect(open("code/app")).toMatch(/^Enter the full path/);
  });
});
