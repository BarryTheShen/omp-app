/** pi with the tests' model, as `src/harness/pi/main.ts` is with the person's. */
import "./within";
import "../../src/harness/pi/environment";
import { runPi } from "../../src/harness/pi/run";
import { options } from "./pi";

runPi(options());
