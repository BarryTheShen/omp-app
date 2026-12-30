/**
 * One React for a test that draws the web's shared parts, as the app is built with one (`metro.config.js`): here they
 * would find the web's own. Imported before them.
 */
import { mock } from "bun:test";
import * as react from "react";

mock.module(Bun.resolveSync("react", `${import.meta.dir}/../../ui/src`), () => react);
