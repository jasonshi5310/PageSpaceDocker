import { execFile } from "node:child_process";
import { lstat, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp, { type Sharp } from "sharp";
import { photoKey, photoName, type Source, type Stamp } from "../shared/book.ts";
import { sameStamp, type Catalog, type Entry } from "../shared/library.ts";
import { directory, hash, missing, mounted, Problem, type Locations, type Roots } from "./storage.ts";

const convert = promisify(execFile);
const chapter = /^[0-9]+部$/;
const sizes = { thumb: 356, canvas: 2200, view: 2688, detail: 5120 };
export type Size = keyof typeof sizes;

// The prebuilt Sharp Linux binary does not include an HEVC decoder.
async function withImage<T>(path: string, use: (image: Sharp) => Promise<T>) {
  if (!/\.heic$/i.test(path)) return use(sharp(path));
  const dir = await mkdtemp(join(tmpdir(), "pagespace-heic-"));
  try {
    await convert("heif-convert", ["--quiet", path, join(dir, "image.png")], { timeout: 60000 });
    const name = (await readdir(dir)).sort().find(n => n.endsWith(".png"));
    if (!name) throw new Error("HEIC 解码器没有输出图像。");
    return await use(sharp(join(dir, name)));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function probe(path: string, stamp: Stamp): Promise<Source> {
  // Sharp can read HEIF dimensions without decoding the entire camera roll.
  const m = await sharp(path).metadata();
  if (!["jpeg", "png", "tiff", "heif"].includes(m.format)) throw new Error("非照片格式。");
  if (stamp.edit) {
    await withImage(path, image => image.autoOrient().resize(256, 256, { fit: "inside" }).raw().toBuffer());
  }
  const flip = (m.orientation ?? 1) >= 5;
  return { stamp, width: flip ? m.height : m.width, height: flip ? m.width : m.height };
}

async function readStamp(dir: string, file: string, edit: boolean): Promise<Stamp | undefined> {
  if (!photoName(file, edit)) return;
  const parts = file.split("/");
  try {
    if (parts.length === 2 && !(await lstat(join(dir, parts[0]!))).isDirectory()) return;
    const s = await lstat(join(dir, file), { bigint: true });
    if (!s.isFile()) return;
    return {
      file, edit, bytes: Number(s.size), modified: Number(s.mtimeNs) / 1e9,
      node: Number(BigInt.asUintN(53, s.ino)), online: true,
    };
  } catch (error) {
    if (!missing(error)) throw error;
  }
}

type Asset = { entry: Entry; root: string; lastSeen: number; loading?: Promise<void> };
export class Photos {
  private loc: Locations;
  private assets = new Map<string, Asset>();
  private previews = new Map<string, Buffer>();
  private previewBytes = 0;
  private rendering = new Map<string, Promise<Buffer>>();
  private active = 0;
  private waiting: (() => void)[] = [];

  constructor(loc: Locations) { this.loc = loc; }

  private async limited<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= 3) await new Promise<void>(resolve => this.waiting.push(resolve));
    else this.active++;
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }

  private async observe(root: string, dir: string, file: string, edit: boolean) {
    const stamp = await readStamp(dir, file, edit);
    if (!stamp) return;
    const id = hash(JSON.stringify([root, stamp]));
    let asset = this.assets.get(id);
    if (!asset) {
      asset = { entry: { id, stamp }, root, lastSeen: Date.now() };
      this.assets.set(id, asset);
      if (edit) return asset.entry;
    }
    asset.lastSeen = Date.now();
    if (!stamp.bytes || asset.entry.source) return asset.entry;
    const current = asset;
    current.loading ??= this.limited(async () => {
      try {
        const source = await probe(join(dir, file), stamp);
        const after = await readStamp(dir, file, edit);
        if (after && sameStamp(stamp, after)) current.entry = { id, stamp, source };
      } catch (error) {
        if (!current.entry.error) console.warn("照片解码失败", file, error);
        current.entry = { id, stamp, error: `无法解码 ${file}` };
      } finally {
        current.loading = undefined;
      }
    });
    await current.loading;
    return current.entry;
  }

  async scan(roots: Roots, used?: Set<string>): Promise<Catalog> {
    if (!mounted(roots)) throw new Problem("请重新连接已挂载的照片目录。");
    const files: Entry[] = [], problems: string[] = [];
    let originalIdentity: string | undefined;
    for (const [root, edit] of [[roots.original, false], [roots.edited, true]] as const) {
      if (!root) continue;
      try {
        const dir = await directory(this.loc, root);
        const stat = await lstat(dir, { bigint: true });
        const identity = `${stat.dev}:${stat.ino}`;
        if (!edit) originalIdentity = identity;
        else if (identity === originalIdentity) {
          problems.push("原片与精修不能挂载到同一文件夹，已暂停精修匹配。");
          continue;
        }
        const top = await readdir(dir, { withFileTypes: true });
        const names = top.filter(e => e.isFile()).map(e => e.name);
        for (const sub of top) {
          if (edit || !sub.isDirectory() || !chapter.test(sub.name)) continue;
          const children = await readdir(join(dir, sub.name), { withFileTypes: true });
          names.push(...children.filter(e => e.isFile()).map(e => `${sub.name}/${e.name}`));
        }
        const queue = names.filter(n => photoName(n, edit) && (!used || used.has(photoKey(n))));
        let cursor = 0;
        const worker = async () => {
          while (cursor < queue.length) {
            const file = queue[cursor++]!;
            try {
              const entry = await this.observe(root, dir, file, edit);
              if (entry) files.push(entry);
            } catch (error) {
              console.warn("无法检查照片", file, error);
              problems.push(`无法检查 ${file}`);
            }
          }
        };
        await Promise.all([worker(), worker(), worker()]);
      } catch (error) {
        console.warn("照片目录不可用", root, error);
        problems.push(`无法读取${edit ? "精修" : "原片"}目录，请检查挂载和权限。`);
      }
    }
    const cutoff = Date.now() - 120000;
    for (const [id, asset] of this.assets) if (asset.lastSeen < cutoff) this.assets.delete(id);
    files.sort((a, b) => Number(a.stamp.edit) - Number(b.stamp.edit)
      || a.stamp.file.localeCompare(b.stamp.file, "zh", { numeric: true }));
    return { files, problems };
  }

  async verify(id: string) {
    const asset = this.assets.get(id);
    if (!asset?.entry.source) throw new Problem("照片尚不可用，请刷新。", 404);
    const { stamp } = asset.entry;
    const dir = await directory(this.loc, asset.root);
    const actual = await readStamp(dir, stamp.file, stamp.edit);
    if (!actual || !sameStamp(actual, stamp)) throw new Problem(`${stamp.file} 已变化，请重新检查。`, 409);
    return join(dir, stamp.file);
  }

  async image<T>(id: string, use: (image: Sharp) => Promise<T>) {
    return this.limited(async () => {
      const path = await this.verify(id);
      const result = await withImage(path, image => use(image.autoOrient().toColourspace("srgb")));
      await this.verify(id);
      return result;
    });
  }

  async preview(id: string, size: Size) {
    const key = `${id}:${size}`;
    const cached = this.previews.get(key);
    if (cached) {
      this.previews.delete(key);
      this.previews.set(key, cached);
      return cached;
    }
    const pending = this.rendering.get(key);
    if (pending) return pending;
    const side = sizes[size];
    const result = this.image(id, image => image
      .resize(side, side, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: size === "thumb" ? 80 : 91 }).toBuffer());
    this.rendering.set(key, result);
    try {
      const bytes = await result;
      this.previewBytes += bytes.length;
      this.previews.set(key, bytes);
      while (this.previewBytes > 128 * 1024 * 1024) {
        const oldest = this.previews.keys().next().value!;
        this.previewBytes -= this.previews.get(oldest)!.length;
        this.previews.delete(oldest);
      }
      return bytes;
    } finally {
      this.rendering.delete(key);
    }
  }
}
