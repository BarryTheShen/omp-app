/**
 * The screen that shows a code to scan, for `sim-check.ts`: a code lives while its screen asks after it, which the check
 * itself cannot do as a flow runs. Prints the code's link, the six digits once a device scanned it, and how it ended;
 * a line on its input allows the device.
 *
 *   bun apps/native/scripts/show-code.ts <server address> <launch token>
 */
import { join } from "node:path";
import { DevicesPort, SHOWN_CODE_ASKED_MS } from "@omp-app/contracts";

const { createAppClient } = (await import(
  join(import.meta.dir, "../../../packages/client/src/index.ts")
)) as typeof import("@omp-app/client");
const [url = "", token = ""] = process.argv.slice(2);
const devices = createAppClient({
  url: `${url.replace(/^http/, "ws")}/ws`,
  token,
  webSocketFactory: (to, protocols) =>
    new WebSocket(to, { protocols, headers: { origin: url } } as never) as never,
}).port(DevicesPort);

let allow = false;
process.stdin.on("data", () => {
  allow = true;
});
const { id, link } = await devices.showCode({});
console.log(link);
for (let told = false; ; await Bun.sleep(SHOWN_CODE_ASKED_MS)) {
  const now = await devices.shownCode({ id });
  if (now.state === "asks") {
    if (!told) console.log(now.number);
    told = true;
    if (allow) await devices.answerCode({ id, requestId: now.requestId, allow });
  } else if (now.state !== "shown") {
    console.log(now.state);
    process.exit(0);
  }
}
