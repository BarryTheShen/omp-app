/** pi with the tests' model, as `src/harness/pi/main.ts` is with the person's. */
import "./within";
import "../../src/harness/pi/environment";
import { run } from "../../src/harness/pi/run";
import { options } from "./pi";

run(options());
