/**
 * One React for what the tests use of the web's shared parts, as the app is built with one (`metro.config.js`): here they
 * would find the web's own. Loaded before any test (`bunfig.toml`).
 */
import { mock } from "bun:test";
import * as react from "react";

mock.module(Bun.resolveSync("react", `${import.meta.dir}/../../ui/src`), () => react);
