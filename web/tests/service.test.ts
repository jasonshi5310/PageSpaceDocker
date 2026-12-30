import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import sharp from "sharp";
import { Photos } from "../backend/photos.ts";
import { createServer } from "../backend/server.ts";
import { directory, readProject, saveProject } from "../backend/storage.ts";
import { makeText, newBook, parseBook } from "../shared/book.ts";
import { customId, type FontCatalog, type TextFont } from "../shared/fonts.ts";
import { groupFiles, reconcile } from "../shared/library.ts";

const run = promisify(execFile);
async function setup(t: TestContext) {
  const data = await mkdtemp(join(tmpdir(), "pagespace-test-"));
  t.after(() => rm(data, { recursive: true, force: true }));
  for (const folder of ["originals", "edits", "projects", "exports", "sample"]) {
    await mkdir(join(data, folder));
  }
  return { data, sample: join(data, "sample") };
}

test("mounts: one-level chapter, actual HEIC, EXIF, repeat observation and replacement invalidation", async t => {
  const loc = await setup(t);
  const photos = new Photos(loc);
  const b = newBook();
  const raw = join(loc.data, "originals"), edit = join(loc.data, "edits", "forest.jpg");
  await mkdir(join(raw, "3部"));
  await mkdir(join(raw, "other"));
  const jpg = join(raw, "other", "base.jpg");
  await sharp({ create: { width: 320, height: 240, channels: 3, background: "#41958d" } }).jpeg().toFile(jpg);
  await run("heif-enc", [jpg, "-o", join(raw, "3部", "Forest.HEIC")]);
  await symlink(join(raw, "other"), join(raw, "8部"));
  await symlink(jpg, join(raw, "outside.jpg"));
  await copyFile(jpg, join(raw, "ignored.tmp.jpg"));
  await copyFile(jpg, edit);
  await assert.rejects(directory(loc, "/data/originals/8部"));
  await assert.rejects(directory(loc, "/data/originals/../projects"));
  const first = await photos.scan(b);
  assert.deepEqual(first.files.map(e => e.stamp.file), ["3部/Forest.HEIC", "forest.jpg"]);
  assert.equal(first.files[0]!.source!.width, 320);
  assert.equal(first.files[1]!.source, undefined);
  const thumb = await photos.preview(first.files[0]!.id, "thumb");
  assert.equal((await sharp(thumb).metadata()).format, "webp");
  const next = reconcile(b, groupFiles(await photos.scan(b)));
  assert.equal(next.choices.get("forest")!.health, "已精修");
  await sharp(jpg).withMetadata({ orientation: 6 }).toFile(edit);
  await assert.rejects(photos.verify(first.files[1]!.id), /已变化/);
  await photos.scan(b);
  const changed = reconcile(next.book, groupFiles(await photos.scan(b)));
  assert.equal(changed.choices.get("forest")!.candidate!.source!.width, 240);
  assert.equal(changed.choices.get("forest")!.health, "待检查");
});

test("project writes compare actual bytes, keep external changes and detach Mac roots", async t => {
  const loc = await setup(t), b = newBook();
  const initial = await saveProject(loc, "中文", b, null);
  const path = join(loc.data, "projects", initial.name);
  const external = JSON.stringify({ ...b, original: "/Users/Elsewhere/Photos" });
  await writeFile(path, external);
  const incoming = await readProject(loc, initial.name);
  assert.equal(incoming.detached, true);
  assert.equal(incoming.book.original, "");
  b.cursor = 2;
  const saved = await saveProject(loc, initial.name, b, initial.revision);
  assert.equal(saved.conflict, true);
  assert.notEqual(saved.name, initial.name);
  assert.equal(await readFile(path, "utf8"), external);
  assert.deepEqual((await readProject(loc, saved.name)).book, b);
  await assert.rejects(saveProject(loc, "../replace", b, null));
  await assert.rejects(saveProject(loc, "中文", b, null));
});

test("font packs are read by content, survive renames and cannot silently substitute a changed file", async t => {
  const loc = await setup(t);
  const app = await createServer(loc, false);
  t.after(() => app.close());
  const pack = join(loc.data, "fonts", "手写");
  await mkdir(pack, { recursive: true });
  const bytes = await readFile("fonts/caveat.ttf");
  const file = join(pack, "My Font.TTF");
  await writeFile(file, bytes);
  await symlink(join(process.cwd(), "fonts", "lato.ttf"), join(pack, "link.ttf"));
  const scan = async () => (await app.inject("/api/fonts")).json<FontCatalog>();
  const catalog = await scan();
  assert.equal(catalog.fonts.length, 1);
  const id = customId.parse(catalog.fonts[0]!.id);
  assert.ok((await app.inject(`/api/fonts/${id}/regular`)).rawPayload.equals(bytes));
  const book = newBook();
  book.sheets[0]!.texts.push({ ...makeText("Summer", [[10, 10], [90, 20]]), font: id });
  const proof = () => app.inject({ method: "POST", url: "/api/exports",
    payload: { book, name: "Custom", target: 300, confirmed: true } });
  await copyFile("fonts/lato.ttf", file);
  assert.equal((await proof()).statusCode, 409);
  assert.deepEqual(await readdir(join(loc.data, "exports")), []);
  await writeFile(join(pack, "renamed.ttf"), bytes);
  assert.ok((await scan()).fonts.some(font => font.id === id));
  const result = await proof();
  assert.equal(result.statusCode, 200, result.body);
});

test("PDF renders distinct handwriting and print faces for Chinese, English and Japanese", async t => {
  const loc = await setup(t);
  const app = await createServer(loc, false);
  t.after(() => app.close());
  const book = newBook();
  const rows: [TextFont, string][] = [
    ["ma-shan-zheng", "夏日海边"], ["zcool-xiaowei", "夏日海边"],
    ["caveat", "Summer"], ["playfair-display", "Summer"],
    ["yomogi", "あの夏"], ["shippori-mincho", "あの夏"],
  ];
  book.sheets[0]!.texts = rows.map(([font, text], i) => ({
    ...makeText(text, [[10, 10 + i * 25], [110, 20]]), font, fontSize: 24,
  }));
  const result = await app.inject({ method: "POST", url: "/api/exports",
    payload: { book, name: "Styles", target: 300, confirmed: true } });
  assert.equal(result.statusCode, 200, result.body);
  const path = join(loc.data, "exports", result.json().name), output = join(loc.data, "styles");
  await run("pdftoppm", ["-singlefile", "-r", "101.6", "-png", path, output]);
  const samples = await Promise.all(rows.map((_, i) => sharp(output + ".png")
    .extract({ left: 40, top: 40 + i * 100, width: 440, height: 80 }).greyscale().raw().toBuffer()));
  for (const [i, sample] of samples.entries()) {
    assert.ok(sample.filter(pixel => pixel < 160).length > 100, rows[i]![0]);
    if (i % 2) assert.ok(sample.filter((pixel, n) => Math.abs(pixel - samples[i - 1]![n]!) > 100).length > 200);
  }
});

test("sample API exports five correctly trimmed PDF pages and never exports missing pixels", async t => {
  const loc = await setup(t);
  const app = await createServer(loc, false);
  t.after(() => app.close());
  const book = parseBook((await app.inject("/api/sample")).json());
  assert.equal(Object.keys(book.links).length, 4);
  assert.equal(book.links.portrait!.current!.width, 720);
  assert.equal(book.links.portrait!.current!.height, 960);
  book.sheets[0]!.texts.push(makeText("封面文字", [[20, 20], [90, 30]]),
    { ...makeText("楷体加粗斜体", [[20, 60], [90, 30]]), font: "kai", bold: true, italic: true });
  const exportBook = (confirmed: boolean) => app.inject({
    method: "POST", url: "/api/exports", payload: { book, name: "Sample", target: 300, confirmed },
  });
  const folder = join(loc.data, "exports");
  assert.match((await exportBook(false)).json().warnings.join(" "), /300 DPI/);
  assert.deepEqual(await readdir(folder), []);
  const result = await exportBook(true);
  assert.equal(result.statusCode, 200, result.body);
  const path = join(folder, result.json().name);
  const { stdout } = await run("pdfinfo", ["-f", "1", "-l", "5", path]);
  assert.match(stdout, /Pages:\s+5\b/);
  const pages = [...stdout.matchAll(/Page\s+\d+ size:\s+([\d.]+) x ([\d.]+) pts/g)];
  assert.equal(pages.length, 5);
  pages.forEach((m, i) => {
    assert.ok(Math.abs(Number(m[1]) * 25.4 / 72 - (i === 0 || i === 4 ? 148 : 296)) < 0.1);
    assert.ok(Math.abs(Number(m[2]) * 25.4 / 72 - 210) < 0.1);
  });
  const output = join(loc.data, "view");
  await run("pdftoppm", ["-f", "3", "-l", "3", "-singlefile", "-scale-to", "592", "-png", path, output]);
  const { data, info } = await sharp(output + ".png").removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const ink = (x: number, y: number) => data[(y * info.width + x) * info.channels]! < 245;
  assert.ok(ink(25, 80) && ink(396, 170) && !ink(396, 80) && !ink(570, 200));
  const textOutput = join(loc.data, "text-view");
  await run("pdftoppm", ["-f", "1", "-l", "1", "-singlefile", "-scale-to", "592", "-png", path, textOutput]);
  const textRegion = await sharp(textOutput + ".png")
    .extract({ left: 52, top: 52, width: 270, height: 82 }).removeAlpha().raw().toBuffer();
  assert.ok(textRegion.some((pixel, index) => index % 3 === 0 && pixel < 180));
  const styledRegion = await sharp(textOutput + ".png")
    .extract({ left: 60, top: 230, width: 300, height: 100 }).removeAlpha().raw().toBuffer();
  assert.ok(styledRegion.some((pixel, index) => index % 3 === 0 && pixel < 180));
  const original = await readFile(path);
  await rm(join(loc.sample, "Portrait.JPG"));
  assert.equal((await exportBook(true)).statusCode, 409);
  assert.deepEqual(await readdir(folder), ["Sample.pdf"]);
  assert.ok(original.equals(await readFile(path)));
});
