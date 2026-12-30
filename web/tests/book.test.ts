import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  makeFrame, makeText, moveSheet, newBook, parseBook, photoKey, portableCopy, restoreStep, type Source,
} from "../shared/book.ts";
import { advice, decimal, density, dpiReport } from "../shared/dpi.ts";
import { box, changePaper, cropTo, grid, page, pan, rect, rendered, resize } from "../shared/layout.ts";
import { groupFiles, reconcile, resolve, type Entry } from "../shared/library.ts";

const trim = { x: 0, y: 0, w: 254, h: 254 };
const source = (width: number, height = width, edit = false): Source => ({
  width, height, stamp: { file: edit ? "sky.png" : "3部/Sky.JPG", bytes: 4567, modified: 123,
    node: 456, online: true, edit },
});
const frame = (w: number, h = w) => makeFrame("sky", [[0, 0], [w, h]]);
const entry = (s: Source): Entry => ({ id: s.stamp.file, stamp: s.stamp, source: s });

test("Swift V1 arrays, optional legacy fields and portable copies retain independent crops", () => {
  const b = newBook();
  b.original = "/Users/Example/Photos";
  b.links = { sky: { fixedOriginal: true, current: source(600, 400) }, unused: { fixedOriginal: false } };
  b.sheets[1]!.frames = [frame(127), { ...frame(127), zoom: 2 }];
  b.sheets[1]!.texts = [makeText("页面标题", [[20, 30], [90, 20]])];
  const roundTrip = parseBook(JSON.parse(JSON.stringify(b)));
  assert.deepEqual(roundTrip, b);
  const legacy = JSON.parse(JSON.stringify({
    ...b, sheets: b.sheets.map(({ texts: _texts, ...sheet }) => sheet),
  }));
  assert.deepEqual(parseBook(legacy).sheets[1]!.texts, []);
  const { font: _font, bold: _bold, italic: _italic, ...plainText } = b.sheets[1]!.texts[0]!;
  const unstyled = JSON.parse(JSON.stringify({
    ...b, sheets: b.sheets.map((sheet, i) => i === 1 ? { ...sheet, texts: [plainText] } : sheet),
  }));
  assert.deepEqual(parseBook(unstyled).sheets[1]!.texts, b.sheets[1]!.texts);
  const copy = portableCopy(b);
  assert.deepEqual(copy.sheets, b.sheets);
  assert.equal(copy.original + copy.edited, "");
  assert.deepEqual(Object.keys(copy.links), ["sky"]);
  assert.deepEqual(copy.links.sky!.current!.stamp, {
    file: "3部/Sky.JPG", edit: false, bytes: 0, modified: 0, node: 0, online: false,
  });
  assert.equal(b.links.sky!.current!.stamp.bytes, 4567);
  assert.deepEqual(portableCopy(parseBook(copy)), copy);
  assert.throws(() => parseBook({ ...b, original: "relative" }));
  assert.throws(() => parseBook({
    ...b, sheets: b.sheets.map((sheet, i) => i === 1
      ? { ...sheet, texts: [{ ...sheet.texts[0], color: "red" }] } : sheet),
  }));
  assert.throws(() => parseBook({
    ...b, sheets: b.sheets.map((sheet, i) => i === 1
      ? { ...sheet, texts: [{ ...sheet.texts[0], font: "comic" }] } : sheet),
  }));
  b.links.sky!.current!.stamp.file = "../Sky.jpg";
  assert.throws(() => parseBook(b));
  b.links.sky!.current!.stamp.file = "Other.jpg";
  assert.throws(() => parseBook(b));
});

test("changing paper preserves spread and side bleed and keeps covers fixed", () => {
  const b = newBook();
  const cover = b.sheets[0]!;
  b.sheets[1]!.frames = (["left", "right", "spread"] as const).map(side =>
    makeFrame("sky", box(page(b.paper, false, side, true))));
  b.sheets[1]!.texts = [makeText("标题", [[10, 20], [40, 30]])];
  changePaper(b, { ...b.paper, width: 210, height: 297, bleed: 5 });
  assert.deepEqual(b.sheets[1]!.frames.map(f => f.box), [
    [[-5, -5], [215, 307]], [[210, -5], [215, 307]], [[-5, -5], [430, 307]],
  ]);
  const textBox = b.sheets[1]!.texts[0]!.box;
  assert.ok(Math.abs(textBox[0][0] - 10 * 210 / 148) < 1e-10);
  assert.ok(Math.abs(textBox[0][1] - 20 * 297 / 210) < 1e-10);
  assert.ok(Math.abs(textBox[1][0] - 40 * 210 / 148) < 1e-10);
  assert.ok(Math.abs(textBox[1][1] - 30 * 297 / 210) < 1e-10);
  moveSheet(b, 0, 1);
  assert.equal(b.sheets[0], cover);
  changePaper(b, { ...b.paper, width: 0, height: 0, margin: 100, binding: 100, gap: 900, cols: 100, rows: 100 });
  const cells = grid(b.paper, false);
  assert.equal(cells.length, 2 * 24 * 24);
  assert.ok(cells.every(c => c.w > 0 && c.h > 0));
});

test("locked resizing anchors the opposite edge, snaps and remains distinct from cropping", () => {
  const f = frame(160, 120);
  const scaled = resize(f, 5, 18, 7, true, { xs: [180], ys: [], radius: 5 });
  assert.deepEqual(scaled.frame.box, [[0, -7.5], [180, 135]]);
  assert.equal(scaled.snaps.x, 180);
  const cropped = cropTo(f, { x: 30, y: 40, w: 75, h: 60 }, 4 / 3);
  assert.deepEqual(rendered(cropped, 4 / 3), rect(f.box));
  const moved = pan(cropped, 4 / 3, 9, -12);
  assert.equal(density(moved, source(3200, 2400), trim).effective, density(f, source(3200, 2400), trim).effective);
  const stretched = resize(frame(127), 5, 127, 0, false).frame;
  assert.equal(density(stretched, source(2000), trim).effective, 200);
});

test("physical DPI distinguishes fill, fit, zoom, outside and both output limits", () => {
  const f = frame(127);
  assert.equal(density(f, source(3000, 1500), trim).effective, 300);
  assert.equal(density({ ...f, fit: true }, source(3000, 1500), trim).effective, 600);
  assert.equal(decimal(density(frame(254), source(2999), trim).effective), "299.9");
  assert.equal(advice({ ...f, zoom: 2 }, 200, 300), "框内缩放可降至 133.3%");
  const large = source(24000);
  assert.equal(density(frame(762), large, { ...trim, w: 762, h: 762 }).proof, 200);
  const detail = { ...frame(254), zoom: 5 };
  assert.equal(density(detail, large, trim).proof, 240);
  const b = newBook();
  b.sheets[1]!.frames = [f, detail, makeFrame("sky", [[0, 260], [50, 50]])];
  const report = dpiReport(b, 300, () => large);
  assert.deepEqual(report.map(r => r.state), ["达标", "PDF 受限", "页外"]);
  assert.equal(dpiReport(b, 300, () => undefined)[0]!.state, "未核实");
});

test("replacements wait, preserve crops, require review or explicit choice and survive layout undo", () => {
  const original = entry(source(1000)), edited = entry(source(500, 500, true));
  const b = newBook();
  b.sheets[1]!.frames = [frame(127), { ...frame(127), zoom: 2 }];
  const pending = resolve([original, { id: edited.id, stamp: edited.stamp }], { fixedOriginal: false });
  assert.equal(pending.health, "等待写入");
  assert.equal(pending.asset, original);
  const update = reconcile(b, groupFiles({ files: [original, edited], problems: [] }));
  assert.equal(update.book.links.sky!.current, edited.source);
  assert.equal(update.book.sheets, b.sheets);
  assert.equal(restoreStep(update.book, { book: b }).links.sky!.current, edited.source);
  assert.equal(restoreStep(update.book, { book: b, changedLink: "sky" }).links.sky, undefined);
  const wide = entry(source(600, 400, true));
  assert.equal(resolve([original, wide], { fixedOriginal: false }).candidate, wide);
  assert.equal(resolve([original, wide, edited], { fixedOriginal: false }).health, "重名");
  assert.equal(photoKey("3部/E\u0301TE.Ver.HEIC"), "éte.ver");
});
