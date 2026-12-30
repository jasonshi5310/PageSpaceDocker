import { clamp, isSingle, normalize, type Book, type Frame, type Paper } from "./book.ts";

export type Point = { x: number; y: number };
export type Rect = Point & { w: number; h: number };
export type Guides = { xs: number[]; ys: number[]; radius: number };
export type Snaps = { x?: number; y?: number };
export type Side = "left" | "right" | "spread";
export const rect = ([[x, y], [w, h]]: Frame["box"]): Rect => ({ x, y, w, h });
export const box = ({ x, y, w, h }: Rect): Frame["box"] => [[x, y], [w, h]];
export const contains = (r: Rect, p: Point) =>
  p.x >= r.x && p.y >= r.y && p.x <= r.x + r.w && p.y <= r.y + r.h;

export function intersect(a: Rect, b: Rect): Rect | undefined {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  if (w > 0 && h > 0) return { x, y, w, h };
}

export function bounds(frames: Frame[]): Rect {
  const rs = frames.map(f => rect(f.box));
  const x = Math.min(...rs.map(r => r.x)), y = Math.min(...rs.map(r => r.y));
  return { x, y, w: Math.max(...rs.map(r => r.x + r.w)) - x, h: Math.max(...rs.map(r => r.y + r.h)) - y };
}

export function page(p: Paper, single: boolean, side: Side = "spread", bleed = false): Rect {
  const d = bleed ? p.bleed : 0;
  const half = !single && side !== "spread";
  return {
    x: half && side === "right" ? p.width : -d, y: -d,
    w: half ? p.width + d : (single ? p.width : 2 * p.width) + 2 * d,
    h: p.height + 2 * d,
  };
}

export function safeRects(p: Paper, single: boolean): Rect[] {
  const r = {
    x: p.margin, y: p.margin, w: p.width - p.margin - (single ? p.margin : p.binding),
    h: p.height - 2 * p.margin,
  };
  return single ? [r] : [r, { ...r, x: p.width + p.binding }];
}

export function grid(p: Paper, single: boolean) {
  const cells: Rect[] = [];
  for (const safe of safeRects(p, single)) {
    const dx = (safe.w + p.gap) / p.cols, dy = (safe.h + p.gap) / p.rows;
    for (let i = 0; i < p.cols; i++) {
      for (let j = 0; j < p.rows; j++) {
        cells.push({ x: safe.x + i * dx, y: safe.y + j * dy, w: dx - p.gap, h: dy - p.gap });
      }
    }
  }
  return cells;
}

export function changePaper(b: Book, p: Paper) {
  normalize(p);
  const old = b.paper;
  if (old.width !== p.width || old.height !== p.height || old.bleed !== p.bleed) {
    b.sheets.forEach((sheet, i) => {
      const single = isSingle(b, i);
      const x = p.width / old.width, y = p.height / old.height;
      for (const f of sheet.frames) {
        const r = rect(f.box);
        const full = (["spread", "left", "right"] as const).find(side => {
          const before = page(old, single, side, true);
          return r.x === before.x && r.y === before.y && r.w === before.w && r.h === before.h;
        });
        f.box = box(full ? page(p, single, full, true)
          : { x: r.x * x, y: r.y * y, w: r.w * x, h: r.h * y });
      }
      for (const item of sheet.texts) {
        item.box = box({
          x: item.box[0][0] * x, y: item.box[0][1] * y,
          w: item.box[1][0] * x, h: item.box[1][1] * y,
        });
      }
    });
  }
  b.paper = p;
}

export function rendered(f: Frame, nativeRatio: number): Rect {
  const r = rect(f.box);
  const ratio = nativeRatio * (f.stretch ?? 1);
  const w = (f.fit ? Math.min : Math.max)(r.w, r.h * ratio) * f.zoom, h = w / ratio;
  return {
    x: clamp(r.x + r.w / 2 - f.focus[0] * w, r.x + Math.min(0, r.w - w), r.x + Math.max(0, r.w - w)),
    y: clamp(r.y + r.h / 2 - f.focus[1] * h, r.y + Math.min(0, r.h - h), r.y + Math.max(0, r.h - h)),
    w, h,
  };
}

export function pan(f: Frame, ratio: number, dx: number, dy: number): Frame {
  const r = rect(f.box);
  const focus = (img: Rect, x: number, y: number): Frame["focus"] => [
    (r.x + r.w / 2 - img.x - x) / img.w, (r.y + r.h / 2 - img.y - y) / img.h,
  ];
  const next = { ...f, focus: focus(rendered(f, ratio), dx, dy) };
  next.focus = focus(rendered(next, ratio), 0, 0);
  return next;
}

export function cropTo(f: Frame, r: Rect, ratio: number): Frame {
  const old = rendered(f, ratio);
  const zoom = clamp(old.w / Math.max(r.w, r.h * ratio * (f.stretch ?? 1)), 1, 12);
  return pan({
    ...f, box: box(r), zoom, fit: false,
    focus: [(r.x + r.w / 2 - old.x) / old.w, (r.y + r.h / 2 - old.y) / old.h],
  }, ratio, 0, 0);
}

export function inscribe(r: Rect, ratio: number) {
  const w = Math.min(r.w, r.h * ratio), h = Math.min(r.h, r.w / ratio);
  if (Math.min(w, h) >= 1 - 1e-8) return { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h };
}

const axes = [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [1, 0], [0, 1], [-1, 0]] as const;
export function handles(r: Rect) {
  return axes.map(([x, y]) => ({ x: r.x + (1 + x) * r.w / 2, y: r.y + (1 + y) * r.h / 2 }));
}

export function anchors(p: Paper, single: boolean, others: Frame[], radius: number): Guides {
  const xs = new Set<number>(), ys = new Set<number>();
  const pages = single ? [page(p, true)] : [page(p, false, "left"), page(p, false, "right")];
  for (const r of [...pages, page(p, single, "spread", true), ...others.map(f => rect(f.box))]) {
    xs.add(r.x).add(r.x + r.w / 2).add(r.x + r.w);
    ys.add(r.y).add(r.y + r.h / 2).add(r.y + r.h);
  }
  for (const r of [...safeRects(p, single), ...grid(p, single)]) {
    xs.add(r.x).add(r.x + r.w);
    ys.add(r.y).add(r.y + r.h);
  }
  return { xs: [...xs].sort((a, b) => a - b), ys: [...ys].sort((a, b) => a - b), radius };
}

function correction(points: number[], lines: number[], radius: number) {
  let delta = 0, line: number | undefined;
  for (const a of lines) {
    for (const p of points) {
      const distance = Math.abs(a - p);
      if (distance < radius) {
        radius = distance;
        delta = a - p;
        line = a;
      }
    }
  }
  return { delta, line };
}

export function moveFrames(frames: Frame[], dx: number, dy: number, guides?: Guides): Snaps {
  const snaps: Snaps = {};
  if (guides) {
    const b = bounds(frames), x = b.x + dx, y = b.y + dy;
    const sx = correction([x, x + b.w / 2, x + b.w], guides.xs, guides.radius);
    const sy = correction([y, y + b.h / 2, y + b.h], guides.ys, guides.radius);
    dx += sx.delta;
    dy += sy.delta;
    snaps.x = sx.line;
    snaps.y = sy.line;
  }
  for (const f of frames) {
    f.box[0][0] += dx;
    f.box[0][1] += dy;
  }
  return snaps;
}

export function resize(f: Frame, handle: number, dx: number, dy: number,
  lock: boolean, guides?: Guides): { frame: Frame; snaps: Snaps } {
  const [sx, sy] = axes[handle]!;
  const r = rect(f.box), vx = sx * r.w, vy = sy * r.h;
  const ax = r.x + (r.w - vx) / 2, ay = r.y + (r.h - vy) / 2;
  let w = r.w + sx * dx, h = r.h + sy * dy;
  const frame = { ...f };
  const snaps: Snaps = {};
  const snap = (a: number, v: number, lines?: number[]) =>
    correction([a], lines ?? [], v === 0 ? 0 : guides?.radius ?? 0);
  if (lock) {
    // Project the pointer onto the diagonal, keeping the opposite grip stationary.
    let k = 1 + (dx * vx + dy * vy) / (vx * vx + vy * vy);
    const x = snap(ax + vx * k, vx, guides?.xs), y = snap(ay + vy * k, vy, guides?.ys);
    if (x.line !== undefined && (y.line === undefined || Math.abs(x.delta / vx) <= Math.abs(y.delta / vy))) {
      k += x.delta / vx;
    } else if (y.line !== undefined) k += y.delta / vy;
    k = clamp(k, Math.max(1 / r.w, 1 / r.h), Math.min(10000 / r.w, 10000 / r.h));
    w = r.w * k;
    h = r.h * k;
    if (x.line !== undefined && Math.abs(ax + sx * w - x.line) < 1e-4) snaps.x = x.line;
    if (y.line !== undefined && Math.abs(ay + sy * h - y.line) < 1e-4) snaps.y = y.line;
  } else {
    const x = snap(ax + sx * w, sx, guides?.xs), y = snap(ay + sy * h, sy, guides?.ys);
    w = clamp(w + sx * x.delta, 1, 10000);
    h = clamp(h + sy * y.delta, 1, 10000);
    frame.stretch = (f.stretch ?? 1) * (w / r.w) / (h / r.h);
    snaps.x = x.line;
    snaps.y = y.line;
  }
  frame.box = [[ax + (sx - 1) * w / 2, ay + (sy - 1) * h / 2], [w, h]];
  return { frame, snaps };
}

export type Alignment = "left" | "cx" | "right" | "top" | "cy" | "bottom" | "spaceX" | "spaceY";
export function align(frames: Frame[], op: Alignment, target?: Rect) {
  if (!frames.length) return;
  const group = bounds(frames);
  if (op === "spaceX" || op === "spaceY") {
    if (frames.length < 3) return;
    const a = op === "spaceX" ? 0 : 1;
    const [start, extent] = box(group);
    const gap = (extent[a] - frames.reduce((sum, f) => sum + f.box[1][a], 0)) / (frames.length - 1);
    let pos = start[a];
    for (const f of [...frames].sort((a1, b1) => a1.box[0][a] - b1.box[0][a])) {
      f.box[0][a] = pos;
      pos += f.box[1][a] + gap;
    }
    return;
  }
  const t = target ?? group;
  for (const f of frames) {
    const b = target ? group : rect(f.box);
    if (op === "left" || op === "cx" || op === "right") {
      f.box[0][0] += t.x - b.x + (t.w - b.w) * (op === "left" ? 0 : op === "cx" ? 0.5 : 1);
    } else {
      f.box[0][1] += t.y - b.y + (t.h - b.h) * (op === "top" ? 0 : op === "cy" ? 0.5 : 1);
    }
  }
}
