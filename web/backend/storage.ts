import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync } from "node:fs";
import { lstat, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { EDITS, ORIGINALS, SAMPLE, parseBook, validLeaf, type Book } from "../shared/book.ts";

export type Locations = { data: string; sample: string };
export type Roots = Pick<Book, "original" | "edited">;

export class Problem extends Error {
  statusCode: number;
  constructor(message: string, status = 400) {
    super(message);
    this.statusCode = status;
  }
}

export const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
export const missing = (e: unknown) => e instanceof Error && "code" in e && e.code === "ENOENT";

function within(root: string, base: string) {
  return root === base || (root.startsWith(base + "/") && root.slice(base.length + 1).split("/").every(validLeaf));
}

export function mounted({ original, edited }: Roots) {
  return (!original || original === SAMPLE || within(original, ORIGINALS))
    && (!edited || within(edited, EDITS) || (within(original, ORIGINALS) && edited === original + "/精修"));
}

// Project paths are virtual mount names. Never interpret a host path in imported JSON.
export async function directory(loc: Locations, root: string) {
  if (root === SAMPLE) return loc.sample;
  if (!within(root, ORIGINALS) && !within(root, EDITS)) throw new Problem("只能访问已挂载的照片目录。");
  let path = loc.data;
  for (const part of root.slice("/data/".length).split("/")) {
    path = join(path, part);
    if (!(await lstat(path)).isDirectory()) throw new Problem("照片目录不能是文件或符号链接。");
  }
  return path;
}

export async function folders(loc: Locations, root: string) {
  const path = await directory(loc, root);
  const children = await readdir(path, { withFileTypes: true });
  return children.filter(d => d.isDirectory() && validLeaf(d.name))
    .map(d => d.name).sort((a, b) => a.localeCompare(b, "zh", { numeric: true }));
}

export function fileName(input: string, extension: ".photobook" | ".pdf") {
  const hasExtension = input.toLowerCase().endsWith(extension);
  const base = hasExtension ? input.slice(0, -extension.length) : input;
  if (!validLeaf(base) || base.trim() !== base || base.endsWith(".") || /[<>:"|?*]/.test(base)
    || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(base) || Buffer.byteLength(base) > 200) {
    throw new Problem("文件名无效，请使用不含路径的简短名称。");
  }
  return hasExtension ? input : base + extension;
}

export async function projectList(loc: Locations) {
  const entries = await readdir(join(loc.data, "projects"), { withFileTypes: true });
  return entries.filter(e => e.isFile() && validLeaf(e.name) && e.name.toLowerCase().endsWith(".photobook"))
    .map(e => e.name).sort((a, b) => a.localeCompare(b, "zh", { numeric: true }));
}

export function decodeBook(data: unknown) {
  try {
    return parseBook(data);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new Problem(error.message);
  }
}

const maxBytes = 16 * 1024 * 1024;
export async function readProject(loc: Locations, name: string) {
  const path = join(loc.data, "projects", fileName(name, ".photobook"));
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > maxBytes) throw new Problem("请选择 16 MB 以内的普通工程文件。");
  const data = await readFile(path);
  let json: unknown;
  try {
    json = JSON.parse(data.toString("utf8"));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Problem("工程不是有效的 JSON。");
  }
  const book = decodeBook(json);
  if (!mounted(book)) {
    book.original = book.edited = "";
    return { book, detached: true, name: "", revision: null };
  }
  return { book, name, detached: false, revision: hash(data) };
}

export async function saveProject(loc: Locations, input: string, book: Book, revision: string | null) {
  if (!mounted(book)) throw new Problem("请先重新选择照片目录。");
  const folder = join(loc.data, "projects");
  let name = fileName(input, ".photobook");
  const dest = join(folder, name);
  const data = Buffer.from(JSON.stringify(book, null, 2));
  if (data.length > maxBytes) throw new Problem("工程已超过 16 MB，请另存无路径副本。");
  const temp = join(folder, `.${randomUUID()}.tmp`);
  try {
    await writeFile(temp, data, { flag: "wx" });
    // Keep the byte comparison and rename together so concurrent clients cannot interleave.
    const stat = lstatSync(dest, { throwIfNoEntry: false });
    if (stat && !revision) throw new Problem("已有同名工程，请换一个名称。", 409);
    const conflict = !!revision && (!stat?.isFile() || stat.size > maxBytes || hash(readFileSync(dest)) !== revision);
    if (conflict) name = `恢复副本 ${randomUUID()}.photobook`;
    renameSync(temp, join(folder, name));
    return { name, revision: hash(data), conflict };
  } finally {
    await rm(temp, { force: true });
  }
}
