/**
 * A computer with agent access, for `sim-check.ts`: it links itself to the check's server with a real one's link, and
 * keeps and checks the phones with a real one's keeper (`apps/device`), so what a phone signs is proven to open a real
 * computer. Nothing runs on it, and its jobs are only told.
 *
 *   bun apps/native/scripts/stand-in-computer.ts <server address> <address it names itself> <one-time code> <folder>
 *
 * Prints `machine <id>`, `code <text>` (what its screen would show a phone), `linked` each time, `added <name>`, and
 * `allowed <json>` or `refused <why>`.
 */
import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { join } from "node:path";
import { type AccessJob, DEVICE_ACCESS_PATHS, phoneCode } from "@omp-app/contracts";
import { MachineLink } from "../../device/src/agent/link";
import { Phones } from "../../device/src/guard/phones";

const [reached = "", named = "", code = "", folder = ""] = process.argv.slice(2);
const raw = (key: KeyObject): Buffer =>
  Buffer.from(String(key.export({ format: "jwk" }).x), "base64url");
const sshString = (bytes: Buffer): Buffer => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return Buffer.concat([length, bytes]);
};
const identity = generateKeyPairSync("ed25519");
const host = raw(generateKeyPairSync("ed25519").publicKey);
const hostKey = Buffer.concat([sshString(Buffer.from("ssh-ed25519")), sshString(host)]);

const answer = await fetch(`${reached}${DEVICE_ACCESS_PATHS.enroll}`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    code,
    alias: "laptop",
    identityKey: raw(identity.publicKey).toString("base64url"),
    hostKey: `ssh-ed25519 ${hostKey.toString("base64")}`,
  }),
});
const { machineId = "" } = (await answer.json()) as { machineId?: string };
if (machineId === "") throw new Error(`the server did not take it: ${answer.status}`);
console.log(`machine ${machineId}`);

const phones = new Phones(join(folder, "phones.json"));
console.log(`code ${phoneCode({ machineId, name: "laptop", secret: phones.show().secret })}`);

let jobs: AccessJob[] = [];
function connect(): void {
  const link = new MachineLink({
    serverOrigin: named,
    machineId,
    sign: (text) => sign(null, Buffer.from(text), identity.privateKey).toString("base64url"),
    socket: (url) =>
      new WebSocket(url.replace(named.replace(/^http/, "ws"), reached.replace(/^http/, "ws"))),
    state: () => ({
      state:
        jobs[0] === undefined
          ? { on: false }
          : { on: true, until: jobs[0].until, sessions: 0, sudoUntil: null },
      reviewPending: false,
    }),
    grants: () => [],
    jobs: () => jobs,
    phones: () => phones.list().map(({ id, name }) => ({ id, name })),
    onPhone: async (ask) => {
      if (ask.op === "number") return { problem: null, number: phones.number(ask.phone) ?? "" };
      if (ask.op === "remove") {
        await phones.remove(ask.phone);
        setTimeout(() => link.sendState());
        return { problem: null };
      }
      if (ask.op === "add") {
        const { phone: id, name, key, proof } = ask;
        const came = await phones.add({ id, name, key }, proof);
        const problem = typeof came === "string" ? null : came.problem;
        console.log(problem === null ? `added ${name}` : `refused ${problem}`);
        setTimeout(() => link.sendState());
        return { problem };
      }
      const { op: _, signature, ...allowance } = ask;
      const { threadId, chat, minutes, folders } = allowance;
      const allowed = phones.allowed(allowance, signature);
      if ("problem" in allowed) {
        console.log(`refused ${allowed.problem}`);
        return allowed;
      }
      console.log(`allowed ${JSON.stringify({ chat, minutes, folders })}`);
      const until = new Date(Date.now() + minutes * 60_000).toISOString();
      const mounted = (path: string) => path.replace("~", "/run/shared");
      jobs = [
        {
          threadId,
          until,
          sudoUntil: null,
          folders: folders.map(({ path, write }) => ({ path, at: mounted(path), write })),
        },
      ];
      setTimeout(() => link.sendState());
      return { problem: null };
    },
    onEndJob: () => {
      jobs = [];
      link.sendState();
    },
    openStream: async () => "nothing runs here",
    onOff: () => {
      jobs = [];
      link.sendState();
    },
    onAuthenticated: () => console.log("linked"),
    // The check starts its server again under it.
    onClosed: () => setTimeout(connect, 500),
  });
}
connect();
