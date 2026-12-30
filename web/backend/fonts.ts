import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { create, type Font } from "fontkit";
import { validLeaf } from "../shared/book.ts";
import { customId, fontFile, isSystemFont, type FontCatalog, type TextFont } from "../shared/fonts.ts";
import { hash, missing, Problem } from "./storage.ts";

const limit = 32 * 1024 * 1024;
const unavailable = () => new Problem("自定义字体缺失或已更改，请恢复原字体并刷新字体，或改选其他字体。", 409);

export function parseFont(bytes: Buffer): Font {
  const face = create(bytes);
  if (face.type !== "TTF" || !face.unitsPerEm || !face.numGlyphs) throw new Problem("不是有效的单字体文件。");
  return face;
}

export class FontLibrary {
  private root: string;
  private files?: Map<TextFont, string>;

  constructor(data: string) {
    this.root = join(data, "fonts");
  }

  async scan(): Promise<FontCatalog> {
    const files = new Map<TextFont, string>();
    const catalog: FontCatalog = { fonts: [], warnings: [] };
    const visit = async (folder: string) => {
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        if (!validLeaf(entry.name)) continue;
        const path = join(folder, entry.name);
        if (entry.isDirectory()) {
          await visit(path);
          continue;
        }
        if (!entry.isFile() || !/\.(ttf|otf)$/i.test(entry.name)) continue;
        try {
          const stat = await lstat(path);
          if (!stat.isFile()) continue;
          if (stat.size > limit) {
            catalog.warnings.push(`${entry.name} 超过 32 MB。`);
            continue;
          }
          const bytes = await readFile(path);
          const id = customId.parse(`custom-${hash(bytes)}`);
          if (files.has(id)) continue;
          const face = parseFont(bytes);
          const label = face.fullName || face.postscriptName || entry.name;
          catalog.fonts.push({ id, label });
          files.set(id, path);
        } catch (error) {
          console.warn("读取字体失败", entry.name, error);
          catalog.warnings.push(`无法识别字体：${entry.name}`);
        }
      }
    };
    const root = await lstat(this.root).catch(error => {
      if (!missing(error)) throw error;
    });
    if (root?.isDirectory()) await visit(this.root);
    else if (root) throw new Problem("请挂载普通字体目录。");
    this.files = files;
    catalog.fonts.sort((a, b) => a.label.localeCompare(b.label, "zh"));
    return catalog;
  }

  async read(id: TextFont, bold: boolean) {
    if (isSystemFont(id)) throw new Problem("系统字体没有独立字体文件。", 404);
    if (!id.startsWith("custom-")) return readFile(join("fonts", `${fontFile(id, bold)}.ttf`));
    if (!this.files) await this.scan();
    const path = this.files?.get(id);
    if (!path) throw unavailable();
    try {
      const stat = await lstat(path);
      if (!stat.isFile() || stat.size > limit) throw unavailable();
      const bytes = await readFile(path);
      if (`custom-${hash(bytes)}` !== id) throw unavailable();
      return bytes;
    } catch (error) {
      if (missing(error)) throw unavailable();
      throw error;
    }
  }
}
