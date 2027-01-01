import { describe, expect, test } from "bun:test";
import { type ServiceProbe, serviceRunsOn } from "./service";

const DATA = "/home/ann/.omp/agent/app";
const computer = (over: Partial<ServiceProbe> = {}): ServiceProbe => ({
  ownGroup: async () => "0::/user.slice/user-1000.slice/user@1000.service/app.slice/term.scope\n",
  serviceProcess: async () => 4711,
  variablesOf: async () => ({ HOME: "/home/ann" }),
  ...over,
});

// A user service is systemd's, and its paths are Linux's.
describe.skipIf(process.platform === "win32")(
  "a start of omp-app while the user service starts",
  () => {
    test("waits for the service on the same data", async () => {
      expect(await serviceRunsOn(DATA, computer())).toBe(true);
    });

    test("waits for none when it is the service itself, when none runs, or where there is no systemd", async () => {
      const itself = async () =>
        "0::/user.slice/user-1000.slice/user@1000.service/app.slice/omp-app.service\n";
      const missing = async () => {
        throw Object.assign(new Error("no such file"), { code: "ENOENT" });
      };
      expect(await serviceRunsOn(DATA, computer({ ownGroup: itself }))).toBe(false);
      expect(await serviceRunsOn(DATA, computer({ serviceProcess: async () => 0 }))).toBe(false);
      expect(await serviceRunsOn(DATA, computer({ serviceProcess: missing }))).toBe(false);
      expect(await serviceRunsOn(DATA, computer({ ownGroup: missing }))).toBe(false);
      // It ended between the two questions.
      expect(await serviceRunsOn(DATA, computer({ variablesOf: missing }))).toBe(false);
    });

    test("leaves a service on other data alone: an app in folders of its own starts beside it", async () => {
      expect(await serviceRunsOn("/tmp/try/app", computer())).toBe(false);
      const moved = async () => ({ HOME: "/home/ann", OMP_APP_DATA_DIR: "/srv/app" });
      expect(await serviceRunsOn(DATA, computer({ variablesOf: moved }))).toBe(false);
      expect(await serviceRunsOn("/srv/app", computer({ variablesOf: moved }))).toBe(true);
    });
  },
);
