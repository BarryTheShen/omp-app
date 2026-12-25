/**
 * A bad line as a program of its own, for a check whose own process stands still while its steps run (the phone's, which
 * waits for each of its flows):
 *
 *   bun serve.ts <address to listen at> <port> <the server's port>
 *
 * It says `READY`, then takes one word a line: the name of a line (`LINES`), `clear` for no line at all, `dead`, or `back`
 * after that. Each is answered with the word and the bytes that came down so far.
 */
import { createInterface } from "node:readline";
import { BadLine, LINES, type LineName, type Weather } from "./bad-line";

const CLEAR: Weather = { delayMs: 0, bytesPerSecond: 1e9 };
const [host = "", port, to] = process.argv.slice(2);
const line = await BadLine.start({
  listen: { host, port: Number(port) },
  to: { host: "127.0.0.1", port: Number(to) },
  weather: CLEAR,
});
console.log("READY 0");
for await (const word of createInterface({ input: process.stdin })) {
  if (word === "dead") line.die();
  else if (word === "back") line.recover();
  else if (word === "clear") line.become(CLEAR);
  else if (Object.hasOwn(LINES, word)) line.become(LINES[word as LineName]);
  else throw new Error(`no line is called "${word}"`);
  console.log(`${word.replaceAll(" ", "-")} ${line.bytes.down}`);
}
await line.close();
