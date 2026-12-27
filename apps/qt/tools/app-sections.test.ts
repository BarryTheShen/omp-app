// The sections the search in Settings finds, in the Qt app (`qml/appsections.mjs`): the web's, as they are now.
import { expect, test } from "bun:test";
import * as web from "../../ui/src/settings/appSections";
import * as qt from "../qml/appsections.mjs";

test("they are the web's (`bun tools/app-sections-qt.ts`)", () => {
	expect(qt.APP_SECTIONS).toEqual(web.APP_SECTIONS as never);
	for (const words of ["", "THEME", "update", "no such setting"])
		expect(qt.appSectionsMatching(words, false)).toEqual(web.appSectionsMatching(words, false) as never);
	expect(qt.appSectionAnchor("look")).toBe(web.appSectionAnchor("look"));
});
