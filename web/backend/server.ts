import { createReadStream, watch, type FSWatcher } from "node:fs";
import { lstat } from "node:fs/promises";
import { join, resolve } from "node:path";
import Fastify from "fastify";
import staticFiles from "@fastify/static";
import websocket from "@fastify/websocket";
import { z } from "zod";
import { targets } from "../shared/dpi.ts";
import { fontSchema } from "../shared/fonts.ts";
import { FontLibrary } from "./fonts.ts";
import { Photos } from "./photos.ts";
import { exportProof } from "./proof.ts";
import { makeSample } from "./sample.ts";
import {
  Problem, decodeBook, directory, folders, hash, fileName, missing, mounted, projectList,
  readProject, saveProject, type Locations,
} from "./storage.ts";

const rootsSchema = z.object({ original: z.string(), edited: z.string() }).refine(mounted);
const nameSchema = z.object({ name: z.string() });
const saveSchema = nameSchema.extend({ book: z.unknown(), revision: z.string().length(64).nullable() });
const exportSchema = nameSchema.extend({
  book: z.unknown(), target: z.number().refine(t => targets.includes(t)), confirmed: z.boolean(),
});

export async function createServer(loc: Locations, serveFrontend = true) {
  const app = Fastify({ bodyLimit: 18 * 1024 * 1024 });
  const photos = new Photos(loc);
  const fonts = new FontLibrary(loc.data);
  const sample = await makeSample(loc.sample, photos);
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({ error: "请求参数无效。" });
    if (error instanceof Problem) return reply.code(error.statusCode).send({ error: error.message });
    if (missing(error)) return reply.code(404).send({ error: "文件或目录不存在，请检查挂载位置。" });
    console.error(req.method, req.routeOptions.url, error);
    if (error instanceof Error && "statusCode" in error && error.statusCode === 413) {
      return reply.code(413).send({ error: "工程文件过大。" });
    }
    return reply.code(500).send({ error: "操作失败，请检查文件、存储空间、目录权限和容器日志。" });
  });
  app.addHook("onRequest", async (req, reply) => {
    const { host, origin } = req.headers;
    if (!host || !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)
      || (origin && origin !== `http://${host}`) || req.headers["sec-fetch-site"] === "cross-site") {
      throw new Problem("仅允许从本机页面访问。", 403);
    }
    reply.header("X-Content-Type-Options", "nosniff").header("X-Frame-Options", "DENY");
    if (req.url.startsWith("/api/")) reply.header("Cache-Control", "no-store");
  });
  await app.register(websocket, { options: { maxPayload: 256 } });
  app.get("/api/health", async () => ({ status: "ok" }));
  app.get("/api/sample", async () => sample);
  app.get("/api/fonts", async () => fonts.scan());
  app.get("/api/fonts/:id/:weight", async (req, reply) => {
    const { id, weight } = z.object({ id: fontSchema, weight: z.enum(["regular", "bold"]) }).parse(req.params);
    const bytes = await fonts.read(id, weight === "bold");
    if (!id.startsWith("custom-")) reply.header("Cache-Control", "private, max-age=86400");
    return reply.type(bytes.toString("ascii", 0, 4) === "OTTO" ? "font/otf" : "font/ttf").send(bytes);
  });
  app.get("/api/folders", async req => folders(loc, z.object({ root: z.string() }).parse(req.query).root));
  app.get("/api/projects", async () => projectList(loc));
  app.get("/api/projects/:name", async req => readProject(loc, nameSchema.parse(req.params).name));
  app.post("/api/projects", async req => {
    const { name, book, revision } = saveSchema.parse(req.body);
    return saveProject(loc, name, decodeBook(book), revision);
  });
  app.get("/api/verify/:id", async req => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    await photos.verify(id);
    return { valid: true };
  });
  app.get("/api/images/:id/:size", async (req, reply) => {
    const { id, size } = z.object({
      id: z.string().regex(/^[\da-f]{64}$/), size: z.enum(["thumb", "canvas", "view", "detail"]),
    }).parse(req.params);
    const bytes = await photos.preview(id, size);
    return reply.header("Cache-Control", "private, max-age=3600, immutable").type("image/webp").send(bytes);
  });
  app.get("/api/watch", { websocket: true }, (socket, req) => {
    const parsed = rootsSchema.safeParse(req.query);
    if (!parsed.success) return socket.close(1008, "Invalid directories");
    const roots = parsed.data;
    let last = "", running = false, again = false;
    let debounce: NodeJS.Timeout | undefined;
    const watchers: FSWatcher[] = [];
    async function scan() {
      if (running) { again = true; return; }
      running = true;
      try {
        const json = JSON.stringify(await photos.scan(roots));
        const revision = hash(json);
        if (socket.readyState === 1 && last !== revision) {
          socket.send(json);
          last = revision;
        }
      } catch (error) {
        console.error("照片扫描失败", error);
        socket.close(1011, "Scan failed");
      } finally {
        running = false;
        if (again && socket.readyState === 1) {
          again = false;
          void scan();
        }
      }
    }
    // Windows writes on a WSL bind mount can be invisible to inotify.
    const timer = setInterval(scan, 2000);
    socket.on("message", () => { last = ""; void scan(); });
    socket.on("error", error => console.warn("素材连接异常", error));
    socket.on("close", () => {
      clearInterval(timer);
      clearTimeout(debounce);
      watchers.forEach(w => w.close());
    });
    for (const root of [roots.original, roots.edited].filter(Boolean)) {
      void directory(loc, root).then(dir => {
        if (socket.readyState !== 1) return;
        const watcher = watch(dir, () => {
          clearTimeout(debounce);
          debounce = setTimeout(scan, 250);
        });
        watcher.on("error", error => console.warn("目录监听异常，继续定时扫描", error));
        watchers.push(watcher);
      }).catch(error => console.warn("无法监听目录，继续定时扫描", error));
    }
    void scan();
  });
  let exporting = false;
  app.post("/api/exports", async req => {
    const { name, book, target, confirmed } = exportSchema.parse(req.body);
    if (exporting) throw new Problem("已有样书正在导出，请稍后再试。", 409);
    exporting = true;
    try {
      return await exportProof(loc, photos, fonts, decodeBook(book), name, target, confirmed);
    } finally {
      exporting = false;
    }
  });
  app.get("/api/exports/:name", async (req, reply) => {
    const name = fileName(nameSchema.parse(req.params).name, ".pdf");
    const path = join(loc.data, "exports", name);
    if (!(await lstat(path)).isFile()) throw new Problem("请选择普通 PDF 文件。");
    return reply.type("application/pdf")
      .header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
      .send(createReadStream(path));
  });
  if (serveFrontend) await app.register(staticFiles, { root: resolve("dist") });
  return app;
}
