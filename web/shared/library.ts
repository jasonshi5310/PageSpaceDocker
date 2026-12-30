import { photoKey, type Book, type Link, type Source, type Stamp } from "./book.ts";

export type Entry = { id: string; stamp: Stamp; source?: Source; error?: string };
export type Catalog = { files: Entry[]; problems: string[] };
export type Health = "原片" | "已精修" | "固定原片" | "等待写入" | "重名" | "待检查" | "缺图" | "无法解码";
export type Choice = {
  current?: Source;
  asset?: Entry;
  candidate?: Entry;
  health: Health;
};

export function sameStamp(a: Stamp, b: Stamp) {
  return a.file === b.file && a.edit === b.edit && a.online === b.online
    && a.bytes === b.bytes && a.modified === b.modified && a.node === b.node;
}

export const ratio = (src?: Source) => src ? src.width / src.height : 1;
export const needsAttention = (health: Health) => !["原片", "已精修", "固定原片"].includes(health);
export const linkOf = (b: Book, k: string): Link =>
  Object.hasOwn(b.links, k) ? b.links[k]! : { fixedOriginal: false };

export function groupFiles(catalog: Catalog) {
  const groups = new Map<string, Entry[]>();
  for (const item of catalog.files) {
    const key = photoKey(item.stamp.file);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

export function resolve(files: Entry[], link: Link): Choice {
  const raw = files.filter(e => !e.stamp.edit), edits = files.filter(e => e.stamp.edit);
  const pick = (list: Entry[], name?: string) => name
    ? list.find(e => e.stamp.file === name) : list.length === 1 ? list[0] : undefined;
  const prior = link.current;
  const original = pick(raw, link.originalChoice);
  let asset = prior ? files.find(e => e.source && sameStamp(e.stamp, prior.stamp)) : undefined;
  const keep = (health: Health, candidate?: Entry): Choice =>
    ({ current: asset?.source ?? prior, asset, health, candidate });
  if (raw.length > 1 && !original) return keep("重名");
  if (!prior && original?.source) asset = original;
  const edit = !link.fixedOriginal && (edits.length > 0 || prior?.stamp.edit || link.editChoice);
  const chosen = edit ? pick(edits, link.editChoice) : original;
  if (!chosen) return keep(edit && edits.length > 1 ? "重名" : "缺图");
  if (!chosen.source) return keep(chosen.error ? "无法解码" : "等待写入");
  const old = asset?.source ?? prior;
  if (old && !link.fixedOriginal && !sameStamp(chosen.stamp, old.stamp)) {
    const next = chosen.source;
    const tolerance = Math.max(0.0002, 0.75 / Math.min(old.width, old.height, next.width, next.height));
    if (Math.abs(ratio(next) / ratio(old) - 1) > tolerance) return keep("待检查", chosen);
  }
  return { asset: chosen, current: chosen.source, health: edit ? "已精修" : link.fixedOriginal ? "固定原片" : "原片" };
}

export function reconcile(b: Book, groups: Map<string, Entry[]>) {
  const used = new Set(b.sheets.flatMap(s => s.frames.map(f => f.key)));
  const keys = new Set(used);
  for (const [k, files] of groups) if (files.some(f => !f.stamp.edit)) keys.add(k);
  const updates: string[] = [];
  const choices = new Map<string, Choice>();
  let links = b.links;
  for (const k of keys) {
    const link = linkOf(b, k);
    const choice = resolve(groups.get(k) ?? [], link);
    choices.set(k, choice);
    const next = choice.current, old = link.current;
    if (next && (!old || !sameStamp(old.stamp, next.stamp) || old.width !== next.width || old.height !== next.height)) {
      if (links === b.links) links = { ...b.links };
      links[k] = { ...link, current: next };
      if (next.stamp.edit && used.has(k)) updates.push(k);
    }
  }
  return { book: links === b.links ? b : { ...b, links }, choices, updates };
}
