// A releases mirror for the scenario's update step (`OMP_DESKTOP_RELEASES`): serves <dir> on 127.0.0.1:<port>, each
// file at <bytes per second>, so the update card's bar has time to fill; HEAD answers with the size, as GitHub does.
//   bun slow-mirror.ts <dir> <port> <bytes per second>
const [dir = ".", port = "8765", rate = "400000"] = Bun.argv.slice(2);
const perTick = Math.max(1, Math.floor(Number(rate) / 10));

Bun.serve({
  hostname: "127.0.0.1",
  port: Number(port),
  async fetch(request) {
    const path = decodeURIComponent(new URL(request.url).pathname);
    if (path.includes("..")) return new Response("no", { status: 400 });
    const file = Bun.file(`${dir}${path}`);
    if (!(await file.exists())) return new Response("missing", { status: 404 });
    const headers = { "content-length": String(file.size) };
    if (request.method === "HEAD") return new Response(null, { headers });
    const bytes = new Uint8Array(await file.arrayBuffer());
    let at = 0;
    const body = new ReadableStream({
      async pull(controller) {
        if (at >= bytes.length) return controller.close();
        controller.enqueue(bytes.subarray(at, at + perTick));
        at += perTick;
        await Bun.sleep(100);
      },
    });
    return new Response(body, { headers });
  },
});
console.log(`mirror of ${dir} on 127.0.0.1:${port}`);
