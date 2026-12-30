import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "./server.ts";

const sample = await mkdtemp(join(tmpdir(), "pagespace-sample-"));
const app = await createServer({ data: "/data", sample });
app.addHook("onClose", async () => rm(sample, { recursive: true, force: true }));
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => void app.close());
}
await app.listen({ port: 8080, host: "0.0.0.0" });
console.log("页间已就绪 · 8080");
