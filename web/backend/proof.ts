import { randomUUID } from "node:crypto";
import { createWriteStream, lstatSync, renameSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Font } from "fontkit";
import PDFDocument from "pdfkit";
import sharp, { type OverlayOptions } from "sharp";
import { clamp, isSingle, type Book, type Frame, type TextBox } from "../shared/book.ts";
import { decimal, dpiReport, raster } from "../shared/dpi.ts";
import { fontFile, isSystemFont, systemFonts } from "../shared/fonts.ts";
import { intersect, page, rect, rendered, type Rect } from "../shared/layout.ts";
import { groupFiles, linkOf, needsAttention, ratio, resolve, sameStamp, type Entry } from "../shared/library.ts";
import type { Photos } from "./photos.ts";
import { parseFont, type FontLibrary } from "./fonts.ts";
import { fileName, Problem, type Locations } from "./storage.ts";

async function preflight(photos: Photos, book: Book, target: number) {
  const used = new Set(book.sheets.flatMap(s => s.frames.map(f => f.key)));
  const groups = groupFiles(await photos.scan(book, used));
  const assets = new Map<string, Entry>();
  const missing: string[] = [], warnings: string[] = [];
  for (const key of used) {
    const link = linkOf(book, key);
    const current = link.current;
    const files = groups.get(key) ?? [];
    const asset = current && files.find(e => e.source && sameStamp(e.stamp, current.stamp));
    if (!asset?.source) {
      missing.push(current?.stamp.file ?? key);
      continue;
    }
    assets.set(key, asset);
    const choice = resolve(files, link);
    if (needsAttention(choice.health) || choice.asset?.id !== asset.id) {
      warnings.push(`${asset.stamp.file} 有更新尚未确认，将沿用当前可读版本。`);
    }
  }
  if (missing.length) throw new Problem(`照片缺失、尚未就绪或已变化，请刷新后重新检查：${missing.join("、")}`, 409);
  const report = dpiReport(book, target, key => assets.get(key)?.source);
  const low = report.filter(r => r.state === "低于目标");
  const limited = report.filter(r => r.state === "PDF 受限");
  const outside = report.filter(r => r.state === "页外").length;
  if (low.length) {
    const min = Math.min(...low.map(r => r.dpi!.effective));
    warnings.push(`${low.length} 个图框低于 ${target} DPI，最低 ${decimal(min)} DPI。`);
  }
  if (limited.length) warnings.push(`${limited.length} 个图框的源图达标，但样书 PDF 受取样上限限制。`);
  if (outside) warnings.push(`${outside} 个图框在成品范围外。`);
  return { assets, warnings };
}

function pixels(part: Rect, whole: Rect, width: number, height: number) {
  const x = (v: number) => Math.round((v - whole.x) * width / whole.w);
  const y = (v: number) => Math.round((v - whole.y) * height / whole.h);
  const left = clamp(x(part.x), 0, width - 1), top = clamp(y(part.y), 0, height - 1);
  return {
    left, top, width: clamp(x(part.x + part.w) - left, 1, width - left),
    height: clamp(y(part.y + part.h) - top, 1, height - top),
  };
}

async function layer(photos: Photos, f: Frame, asset: Entry, trim: Rect): Promise<OverlayOptions | undefined> {
  const image = rendered(f, ratio(asset.source));
  const frame = intersect(rect(f.box), trim);
  const visible = frame && intersect(frame, image);
  if (!visible) return;
  const sampling = raster(trim);
  const dest = pixels(visible, trim, sampling.w, sampling.h);
  const side = sampling.maxSide(image);
  const source = asset.source!;
  const k = Math.min(1, side / Math.max(source.width, source.height));
  const w = Math.max(1, Math.round(source.width * k)), h = Math.max(1, Math.round(source.height * k));
  const region = pixels(visible, image, w, h);
  // Crop before enlarging. A zoomed image may extend far beyond a 6000px spread.
  const cropped = await photos.image(asset.id, input => input.resize(w, h, { fit: "fill" })
    .extract(region).ensureAlpha().raw().toBuffer({ resolveWithObject: true }));
  const input = await sharp(cropped.data, { raw: cropped.info })
    .resize(dest.width, dest.height, { fit: "fill" }).png().toBuffer();
  return { input, left: dest.left, top: dest.top };
}

function escapeXml(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

function wrapText(item: TextBox) {
  const maxWidth = item.box[1][0] * 72 / 25.4, lines: string[] = [], latin = item.bold ? 0.6 : 0.55;
  const widthOf = (char: string) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}]/u.test(char)
    ? item.fontSize : /\s/u.test(char) ? item.fontSize * 0.33 : item.fontSize * latin;
  for (const paragraph of item.text.split(/\r\n?|\n/)) {
    let line = "", width = 0;
    for (const char of paragraph) {
      const charWidth = widthOf(char);
      if (line && width + charWidth > maxWidth) {
        lines.push(line);
        line = "";
        width = 0;
      }
      line += char;
      width += charWidth;
    }
    lines.push(line);
  }
  const maxLines = Math.floor(item.box[1][1] * 72 / 25.4 / (item.fontSize * 1.2));
  return lines.slice(0, maxLines);
}

// CJK fonts have no italic face, so slant each line around its baseline like browsers do.
const italicSkew = 0.25;

// Use the font file's outlines, not a system family name that can match another installed font.
function outlinedText(item: TextBox, font: Font, size: number, width: number, height: number) {
  const scale = size / font.unitsPerEm;
  const stroke = item.bold && fontFile(item.font, true) === item.font
    ? ` stroke="${item.color}" stroke-width="${font.unitsPerEm * 0.035}" stroke-linejoin="round"` : "";
  const skew = item.italic ? ` matrix(1 0 ${-italicSkew} 1 0 0)` : "";
  const paths: string[] = [];
  let row = 0;
  for (const paragraph of item.text.split(/\r\n?|\n/)) {
    const run = font.layout(paragraph);
    let x = 0;
    for (const [i, glyph] of run.glyphs.entries()) {
      const pos = run.positions[i]!;
      const advance = glyph.id ? pos.xAdvance * scale : size;
      if (x && x + advance > width) { row++; x = 0; }
      if ((row + 1) * size * 1.2 > height) return paths.join("");
      const y = size * (1 + row * 1.2);
      if (!glyph.id) {
        const char = escapeXml(String.fromCodePoint(...glyph.codePoints));
        paths.push(`<text transform="translate(${x} ${y})${skew}" font-family="Noto Sans CJK SC" font-size="${size}" font-weight="${item.bold ? 700 : 400}">${char}</text>`);
      } else {
        const transform = `translate(${x + pos.xOffset * scale} ${y - pos.yOffset * scale})${skew} scale(${scale} ${-scale})`;
        paths.push(`<path transform="${transform}"${stroke} d="${glyph.path.toSVG()}"/>`);
      }
      x += advance;
    }
    row++;
  }
  return paths.join("");
}

async function textOverlay(items: TextBox[], trim: Rect, width: number, height: number, fonts: FontLibrary) {
  const sx = width / trim.w, sy = height / trim.h;
  const definitions: string[] = [], elements: string[] = [];
  const faces = new Map<string, Font>();
  for (const [index, item] of items.entries()) {
    const box = rect(item.box), id = `text-${index}`;
    const x = (box.x - trim.x) * sx, y = (box.y - trim.y) * sy;
    const w = box.w * sx, h = box.h * sy, fontSize = item.fontSize * sx * 25.4 / 72;
    definitions.push(`<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath>`);
    if (!isSystemFont(item.font)) {
      const key = fontFile(item.font, item.bold);
      const face = faces.get(key) ?? parseFont(await fonts.read(item.font, item.bold));
      faces.set(key, face);
      const paths = outlinedText(item, face, fontSize, w, h);
      elements.push(`<g clip-path="url(#${id})" fill="${item.color}"><g transform="translate(${x} ${y})">${paths}</g></g>`);
      continue;
    }
    const font = systemFonts[item.font];
    const weight = !item.bold ? "" : font.bold ? ` font-weight="bold"`
      : ` stroke="${item.color}" stroke-width="${fontSize * 0.04}" stroke-linejoin="round"`;
    const lines = wrapText(item).map((line, row) => {
      const baseline = y + fontSize * (1 + row * 1.2);
      const slant = item.italic ? ` transform="matrix(1 0 ${-italicSkew} 1 ${italicSkew * baseline} 0)"` : "";
      return `<text x="${x}" y="${baseline}"${slant}>${escapeXml(line)}</text>`;
    }).join("");
    elements.push(`<g clip-path="url(#${id})" font-family="${font.pdf}, sans-serif" font-size="${fontSize}" fill="${item.color}"${weight}>${lines}</g>`);
  }
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs>${definitions.join("")}</defs>${elements.join("")}</svg>`);
}

export async function exportProof(loc: Locations, photos: Photos, fonts: FontLibrary, book: Book,
  name: string, target: number, confirmed: boolean) {
  const firstName = fileName(name, ".pdf");
  const { assets, warnings } = await preflight(photos, book, target);
  if (warnings.length && !confirmed) return { warnings };
  const folder = join(loc.data, "exports");
  const temp = join(folder, `.${randomUUID()}.tmp`);
  const pdf = new PDFDocument({ autoFirstPage: false, margin: 0 });
  const written = pipeline(pdf, createWriteStream(temp, { flags: "wx" }))
    .then(() => undefined, (e: Error) => e);
  try {
    for (const [i, sheet] of book.sheets.entries()) {
      const trim = page(book.paper, isSingle(book, i));
      const { w, h } = raster(trim);
      const layers: OverlayOptions[] = [];
      for (const frame of sheet.frames) {
        const item = await layer(photos, frame, assets.get(frame.key)!, trim);
        if (item) layers.push(item);
      }
      if (sheet.texts.length) {
        const overlay = await textOverlay(sheet.texts, trim, w, h, fonts);
        layers.push({ input: await sharp(overlay).png().toBuffer(), left: 0, top: 0 });
      }
      const pageImage = await sharp({ create: { width: w, height: h, channels: 3, background: "#ffffff" } })
        .composite(layers).toColourspace("srgb").jpeg({ quality: 91 }).toBuffer();
      const width = trim.w * 72 / 25.4, height = trim.h * 72 / 25.4;
      pdf.addPage({ size: [width, height] }).image(pageImage, 0, 0, { width, height });
    }
    pdf.end();
    const error = await written;
    if (error) throw error;
    for (const item of assets.values()) await photos.verify(item.id);
    let output = firstName;
    for (let i = 2; lstatSync(join(folder, output), { throwIfNoEntry: false }); i++) {
      output = `${firstName.slice(0, -4)} (${i}).pdf`;
    }
    renameSync(temp, join(folder, output));
    return { name: output, warnings };
  } finally {
    pdf.destroy();
    await written;
    await rm(temp, { force: true });
  }
}
