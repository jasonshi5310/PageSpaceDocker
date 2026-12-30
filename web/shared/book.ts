import { z } from "zod";
import { fontSchema } from "./fonts.ts";

export const ORIGINALS = "/data/originals";
export const EDITS = "/data/edits";
export const SAMPLE = "/sample";

export function clamp(n: number, min: number, max: number) {
  return Math.min(Math.max(n, min), Math.max(min, max));
}

export function photoKey(file: string) {
  return file.slice(file.lastIndexOf("/") + 1, file.lastIndexOf(".")).normalize("NFC").toLowerCase();
}

export function validLeaf(name: string) {
  return !!name && !name.startsWith(".") && !/[\\/\x00-\x1f]/.test(name);
}

export function photoName(file: string, edited: boolean) {
  const parts = file.split("/");
  const name = parts.pop()!;
  return (!parts.length || (!edited && parts.length === 1 && /^[0-9]+部$/.test(parts[0]!)))
    && validLeaf(name) && !name.startsWith("~") && !/\.tmp\./i.test(name)
    && /\.(heic|jpe?g|png|tiff?)$/i.test(name) && photoKey(file) !== "__proto__";
}

const key = z.string().min(1).refine(k => !/[\\/\0]/.test(k) && k !== "__proto__");
const id = z.string().regex(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i);
const stampSchema = z.object({
  file: z.string(), edit: z.boolean(), bytes: z.int().nonnegative(),
  modified: z.number(), node: z.number().nonnegative().refine(Number.isInteger), online: z.boolean(),
}).refine(s => photoName(s.file, s.edit));
const sourceSchema = z.object({
  stamp: stampSchema, width: z.int32().positive(), height: z.int32().positive(),
});
const linkSchema = z.object({
  fixedOriginal: z.boolean(),
  originalChoice: z.string().refine(s => photoName(s, false)).optional(),
  editChoice: z.string().refine(s => photoName(s, true)).optional(),
  current: sourceSchema.optional(),
});
const paperSchema = z.object({
  width: z.number(), height: z.number(), bleed: z.number(), margin: z.number(),
  binding: z.number(), gap: z.number(), cols: z.int(), rows: z.int(),
  guides: z.boolean(), grid: z.boolean(), safe: z.boolean(), seam: z.boolean(),
  trim: z.boolean(), snap: z.boolean(), cropGrid: z.union([z.literal(2), z.literal(3)]).optional(),
});

// Swift encodes CGRect as [origin, size], not an object of four properties.
const pair = (min: number, max: number) => {
  const n = z.number().min(min).max(max);
  return z.tuple([n, n]);
};
const frameSchema = z.object({
  id, key, box: z.tuple([pair(-1e8, 1e8), pair(1e-6, 1e7)]),
  fit: z.boolean(), zoom: z.number().min(1).max(12), focus: pair(-1e7, 1e7),
  keepRatio: z.boolean().optional(), stretch: z.number().min(1e-10).max(1e10).optional(),
});
const textBoxSchema = z.object({
  id, text: z.string().max(2000), box: z.tuple([pair(-1e8, 1e8), pair(1e-6, 1e7)]),
  fontSize: z.number().min(1).max(144), color: z.string().regex(/^#[\da-f]{6}$/i),
  font: fontSchema.default("sans"),
  bold: z.boolean().default(false), italic: z.boolean().default(false),
});
const unique = (items: { id: string }[]) =>
  new Set(items.map(i => i.id.toLowerCase())).size === items.length;
const sheetSchema = z.object({
  id, frames: z.array(frameSchema).refine(unique), texts: z.array(textBoxSchema).default([]).refine(unique),
});
const root = z.string().refine(s => !s || (s.startsWith("/") && !s.includes("\0")));
const bookSchema = z.object({
  version: z.literal(1), paper: paperSchema, sheets: z.array(sheetSchema).min(2).refine(unique),
  cursor: z.int().nonnegative(), original: root, edited: root, links: z.record(key, linkSchema),
}).refine(b => b.cursor < b.sheets.length && Object.entries(b.links).every(
  ([k, l]) => !l.current || photoKey(l.current.stamp.file) === k,
));
export type Book = z.infer<typeof bookSchema>;
export type Paper = z.infer<typeof paperSchema>;
export type Sheet = z.infer<typeof sheetSchema>;
export type Frame = z.infer<typeof frameSchema>;
export type TextBox = z.infer<typeof textBoxSchema>;
export type Stamp = z.infer<typeof stampSchema>;
export type Source = z.infer<typeof sourceSchema>;
export type Link = z.infer<typeof linkSchema>;

export const uuid = () => crypto.randomUUID().toUpperCase();
export const emptySheet = (): Sheet => ({ id: uuid(), frames: [], texts: [] });
export function newBook(): Book {
  return {
    version: 1, cursor: 1, original: ORIGINALS, edited: EDITS, links: {},
    paper: {
      width: 148, height: 210, bleed: 3, margin: 10, binding: 5,
      gap: 4, cols: 3, rows: 3, guides: true, grid: false,
      safe: true, seam: true, trim: true, snap: true,
    },
    sheets: [emptySheet(), emptySheet(), emptySheet()],
  };
}

export function normalize(p: Paper) {
  p.width = clamp(p.width, 30, 1000);
  p.height = clamp(p.height, 30, 1000);
  p.bleed = clamp(p.bleed, 0, 30);
  p.margin = clamp(p.margin, 0, Math.min(p.width, p.height) * 0.45);
  p.binding = clamp(p.binding, 0, p.width * 0.45);
  p.cols = clamp(Math.round(p.cols), 1, 24);
  p.rows = clamp(Math.round(p.rows), 1, 24);
  const width = p.width - p.margin - Math.max(p.binding, p.margin);
  p.gap = clamp(p.gap, 0, Math.min(
    p.cols === 1 ? 100 : width / p.cols, p.rows === 1 ? 100 : (p.height - 2 * p.margin) / p.rows,
  ));
}

export function parseBook(input: unknown): Book {
  const result = bookSchema.safeParse(input);
  if (!result.success) {
    const field = result.error.issues[0]?.path.join(".");
    throw new Error(`无效的 .photobook 工程，请检查${field || "工程版本、页序或照片链接"}。`);
  }
  normalize(result.data.paper);
  return result.data;
}

export function portableCopy(book: Book): Book {
  const used = new Set(book.sheets.flatMap(s => s.frames.map(f => f.key)));
  const copy = structuredClone(book);
  copy.original = copy.edited = "";
  for (const [k, link] of Object.entries(copy.links)) {
    if (!used.has(k)) delete copy.links[k];
    else if (link.current) {
      Object.assign(link.current.stamp, { bytes: 0, modified: 0, node: 0, online: false });
    }
  }
  return copy;
}

export const isSingle = (b: Book, i: number) => i === 0 || i === b.sheets.length - 1;
export const sheetTitle = (b: Book, i: number) => i === 0 ? "封面" : isSingle(b, i) ? "封底"
  : `${String(i * 2).padStart(2, "0")} – ${String(i * 2 + 1).padStart(2, "0")}`;

export function moveSheet(book: Book, from: number, to: number) {
  if (!book.sheets[from] || !book.sheets[to] || isSingle(book, from) || isSingle(book, to) || from === to) return;
  book.sheets.splice(to, 0, ...book.sheets.splice(from, 1));
  book.cursor = to;
}

export function resetFrame(frame: Frame, fit = false) {
  frame.fit = fit;
  frame.zoom = 1;
  frame.focus = [0.5, 0.5];
  delete frame.stretch;
}

export function makeFrame(key: string, box: Frame["box"]): Frame {
  return { id: uuid(), key, box, fit: false, zoom: 1, focus: [0.5, 0.5] };
}

export function makeText(text: string, box: TextBox["box"]): TextBox {
  return { id: uuid(), text, box, fontSize: 14, color: "#222222", font: "sans", bold: false, italic: false };
}

export type HistoryStep = { book: Book; changedLink?: string };

// A layout undo keeps the newest files. A manual version change also undoes its own link.
export function restoreStep(current: Book, step: HistoryStep): Book {
  const { book: old, changedLink: k } = step;
  const links = { ...current.links };
  if (k && current.original === old.original && current.edited === old.edited) {
    if (old.links[k]) links[k] = old.links[k];
    else delete links[k];
  }
  return { ...old, original: current.original, edited: current.edited, links };
}
