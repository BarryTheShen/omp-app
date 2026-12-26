/**
 * For the guard's tests only: says lines on the records socket from inside a session, as a program an agent runs there
 * could, and prints what the guard answered and whether it closed the connection.
 * usage: bun test-say.ts <base64 of a JSON array of lines>   (the socket is the session's own, OMP_ACCESS_RECORDS)
 */
export {};

let answer = "";
let closed = false;
const socket = await Bun.connect({
  unix: process.env.OMP_ACCESS_RECORDS ?? "",
  socket: {
    data(_socket, chunk) {
      answer += new TextDecoder().decode(chunk);
    },
    close() {
      closed = true;
    },
  },
});
const lines = JSON.parse(Buffer.from(process.argv[2] ?? "", "base64").toString()) as object[];
for (const line of lines) socket.write(`${JSON.stringify(line)}\n`);
await Bun.sleep(300);
console.log(JSON.stringify({ answer, closed }));
process.exit(0);
