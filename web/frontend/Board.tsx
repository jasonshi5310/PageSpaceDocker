import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { Circle, Group, Image as Bitmap, Layer, Line, Rect, Stage, Text as CanvasText } from "react-konva";
import { FolderOpen, Images } from "lucide-react";
import { clamp, photoKey, type Frame, type TextBox } from "../shared/book.ts";
import {
  anchors, contains, cropTo, grid, handles, moveFrames, page, pan, rect, rendered, resize, safeRects,
  type Guides, type Point, type Rect as Area, type Snaps,
} from "../shared/layout.ts";
import { ratio } from "../shared/library.ts";
import { imageURL } from "./api.ts";
import type { Editor } from "./editor.ts";

const accent = "#cf4e2d";
const cool = "#19899c";
const props = (r: Area) => ({ x: r.x, y: r.y, width: r.w, height: r.h });
const clip = (r: Area) => ({ clipX: r.x, clipY: r.y, clipWidth: r.w, clipHeight: r.h });

function Photo({ s, f, unmasked = false }: { s: Editor; f: Frame; unmasked?: boolean }) {
  const asset = s.asset(f.key);
  const url = asset && imageURL(asset.id, "canvas");
  const [image, setImage] = useState<HTMLImageElement>();
  useEffect(() => {
    if (!url) return;
    const next = new Image();
    next.onload = () => setImage(next);
    next.onerror = () => s.notify(`预览加载失败：${s.file(f.key)}`);
    next.src = url;
    return () => { next.onload = next.onerror = null; };
  }, [url, f.key, s]);
  const r = rect(f.box);
  const img = url && image?.getAttribute("src") === url
    ? <Bitmap image={image} {...props(rendered(f, ratio(s.source(f.key))))} />
    : <Rect {...props(r)} fill={url ? "#ebe9e6" : "#e2d7d1"} />;
  return unmasked ? img : <Group {...clip(r)}>{img}</Group>;
}

function gripAt(p: Point, r: Area, scale: number, crop: boolean) {
  const radius = (crop ? 11 : 10) / scale;
  let min = Math.min(radius, Math.hypot(r.x + r.w / 2 - p.x, r.y + r.h / 2 - p.y)), index = -1;
  handles(r).forEach((g, i) => {
    const gap = Math.hypot(g.x - p.x, g.y - p.y);
    if (gap < min) { index = i; min = gap; }
  });
  if (!crop || index !== -1) return index;
  const d = Math.min(6 / scale, 0.22 * Math.min(r.w, r.h));
  if (!contains({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d }, p)) return -1;
  const edges = [Math.abs(p.y - r.y), Math.abs(p.x - r.x - r.w), Math.abs(p.y - r.y - r.h), Math.abs(p.x - r.x)];
  const gap = Math.min(...edges);
  return gap <= d ? 4 + edges.indexOf(gap) : -1;
}

function Marks({ r, unit, crop, divisions }: { r: Area; unit: number; crop: boolean; divisions: number }) {
  const leg = Math.min(13 * unit, r.w / 6, r.h / 6);
  return <>
    <Rect {...props(r)} stroke={crop ? "white" : accent} strokeWidth={unit * 1.6} />
    {crop && Array.from({ length: divisions - 1 }, (_, i) => {
      const x = r.x + r.w * (i + 1) / divisions, y = r.y + r.h * (i + 1) / divisions;
      return <Group key={i} opacity={0.62}>
        <Line points={[x, r.y, x, r.y + r.h]} stroke="white" strokeWidth={unit} />
        <Line points={[r.x, y, r.x + r.w, y]} stroke="white" strokeWidth={unit} />
      </Group>;
    })}
    {handles(r).map(({ x, y }, i) => {
      if (!crop) return <Circle x={x} y={y} key={i} radius={4.2 * unit} fill="white" stroke={accent} strokeWidth={unit * 1.6} />;
      const dx = x === r.x ? leg : -leg, dy = y === r.y ? leg : -leg;
      const points = i < 4 ? [x + dx, y, x, y, x, y + dy]
        : i % 2 ? [x, y - leg, x, y + leg] : [x - leg, y, x + leg, y];
      return <Line key={i} points={points} stroke="white" strokeWidth={unit * 3} lineCap="round"
        shadowColor="#000" shadowOpacity={0.65} shadowBlur={3 * unit} />;
    })}
  </>;
}

type Drag = {
  part: "body" | "handle" | "crop" | "cropHandle" | "pan" | "text";
  start: Point; handle: number; frames: Frame[]; text?: TextBox; guides?: Guides;
};

export function Board({ s }: { s: Editor }) {
  const host = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [snaps, setSnaps] = useState<Snaps>({});
  const [size, setSize] = useState({ w: 1, h: 1 });
  const [target, setTarget] = useState(false);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ w: Math.floor(entry.contentRect.width), h: Math.floor(entry.contentRect.height) });
    });
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, []);
  const p = s.paper, single = s.single;
  const trim = page(p, single), outer = page(p, single, "spread", !s.reading);
  const fit = Math.max(0.01, Math.min((size.w - 46) / outer.w, (size.h - 46) / outer.h));
  const scale = fit * s.zoom, unit = 1 / scale;
  const ox = size.w / 2 - trim.w * scale / 2 + s.offset.x, oy = size.h / 2 - trim.h * scale / 2 + s.offset.y;
  useLayoutEffect(() => { s.canvas = { ...size, fit }; }, [s, size, fit]);
  const guides = !s.reading && p.guides;
  const crop = s.crop?.draft;
  const frames = s.frames;
  const active = s.selected.size === 1 ? s.frame : undefined;
  const activeText = s.selectedText;

  function point(event: { clientX: number; clientY: number }): Point {
    const b = host.current!.getBoundingClientRect();
    return { x: (event.clientX - b.left - ox) / scale, y: (event.clientY - b.top - oy) / scale };
  }

  useEffect(() => {
    const element = host.current!;
    function wheel(e: WheelEvent) {
      if (s.reading || s.dialog) return;
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.06 : 0.002));
      if (s.crop) {
        s.crop.draft = { ...s.crop.draft, zoom: clamp(s.crop.draft.zoom * factor, 1, 12) };
        s.render();
      } else if (e.ctrlKey || e.metaKey) {
        const b = element.getBoundingClientRect();
        s.zoomAt(factor, { x: e.clientX - b.left - b.width / 2, y: e.clientY - b.top - b.height / 2 });
      } else if (s.zoom > 1) s.pan(-e.deltaX, -e.deltaY);
    }
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [s]);

  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button > 1 || s.dialog || s.exporting || drag.current || !e.isPrimary) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const start = point(e);
    if (s.reading) {
      s.go(s.i + (start.x < trim.w / 2 ? -1 : 1));
      return;
    }
    if (!crop) {
      const hit = s.texts.findLast(item => contains(rect(item.box), start));
      if (hit) {
        s.selectText(hit.id);
        drag.current = { part: "text", start, handle: -1, frames, text: hit };
        return;
      }
    }
    const handle = active ? gripAt(start, rect(active.box), scale, !!crop) : -1;
    let part: Drag["part"];
    if (e.button === 1) part = "pan";
    else if (crop) {
      if (handle >= 0) part = "cropHandle";
      else if (contains(rect(crop.box), start)) part = "crop";
      else { s.finishCrop(true); return; }
    } else if (handle >= 0) part = "handle";
    else {
      const hit = frames.findLast(f => contains(rect(f.box), start));
      if (!hit) {
        s.select([]);
        if (s.zoom <= 1) return;
        part = "pan";
      } else {
        if (e.ctrlKey || e.metaKey || e.shiftKey) {
          if (s.selected.has(hit.id)) { s.select([...s.selected].filter(id => id !== hit.id)); return; }
          s.select([...s.selected, hit.id]);
        } else if (!s.selected.has(hit.id)) s.select([hit.id]);
        part = "body";
      }
    }
    drag.current = {
      part, start, handle, frames,
      guides: p.snap ? anchors(p, single, frames.filter(f => !s.selected.has(f.id)), 5 / scale) : undefined,
    };
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    const q = point(e), d = drag.current;
    if (!d) {
      const grip = active ? gripAt(q, rect(active.box), scale, !!crop) : -1;
      const cursors = ["nwse", "nesw", "nwse", "nesw", "ns", "ew", "ns", "ew"];
      e.currentTarget.style.cursor = s.reading ? "pointer" : grip >= 0 ? `${cursors[grip]}-resize`
        : s.texts.some(item => contains(rect(item.box), q)) || frames.some(f => contains(rect(f.box), q))
          ? "move" : s.zoom > 1 ? "grab" : "default";
      return;
    }
    const dx = q.x - d.start.x, dy = q.y - d.start.y;
    if (d.part === "text" && d.text) {
      if (Math.hypot(dx, dy) * scale >= 1) s.moveTextDraft(d.text, dx, dy);
      return;
    }
    const lines = e.altKey ? undefined : d.guides;
    if (d.part === "pan") { s.pan(dx * scale, dy * scale); return; }
    if (Math.hypot(dx, dy) * scale < 1 && !s.live && !s.crop) return;
    const next = structuredClone(d.frames);
    const selected = next.filter(f => s.selected.has(f.id));
    const f = selected[0];
    if (!f) return;
    const native = ratio(s.source(f.key));
    if (d.part === "crop" && s.crop) {
      s.crop.draft = pan(f, native, dx, dy);
    } else if (d.part === "body") {
      setSnaps(moveFrames(selected, dx, dy, lines));
      s.live = next;
    } else {
      const resized = resize(f, d.handle, dx, dy, e.shiftKey || (s.crop ? s.crop.aspect !== "自由" : f.keepRatio !== false), lines);
      setSnaps(resized.snaps);
      if (s.crop) s.crop.draft = cropTo(f, rect(resized.frame.box), native);
      else {
        Object.assign(f, resized.frame);
        s.live = next;
      }
    }
    s.render();
  }

  function up(keep: boolean) {
    const d = drag.current;
    if (!d) return;
    if (d.part === "text") {
      drag.current = null;
      s.finishTextDrag(keep);
      return;
    }
    if (s.crop) {
      const before = d.frames.find(f => f.id === s.crop!.draft.id);
      if (!keep && before) s.crop.draft = before;
      else if (d.part === "cropHandle") s.crop.reference = rect(s.crop.draft.box);
    }
    drag.current = null;
    setSnaps({});
    s.finishDrag(keep);
  }

  return <div ref={host} className={`board ${target ? "drop-target" : ""}`} aria-label="排版画布"
    onPointerDown={down} onPointerMove={move} onPointerUp={() => up(true)} onPointerCancel={() => up(false)}
    onLostPointerCapture={() => up(false)}
    onDoubleClick={e => {
      if (s.reading || s.crop) return;
      const start = point(e);
      const text = s.texts.findLast(item => contains(rect(item.box), start));
      if (text) { s.selectText(text.id); return; }
      const hit = frames.findLast(f => contains(rect(f.box), start));
      if (hit) { s.select([hit.id]); s.startCrop(); } else s.fit();
    }}
    onDragOver={e => { e.preventDefault(); setTarget(!s.crop && !s.locked); }}
    onDragLeave={() => setTarget(false)}
    onDrop={e => {
      e.preventDefault();
      setTarget(false);
      let key = e.dataTransfer.getData("application/x-pagespace-photo");
      const file = e.dataTransfer.files[0];
      if (!key && file) {
        const candidate = photoKey(file.name);
        if (s.groups.get(candidate)?.some(item => !item.stamp.edit && item.stamp.file.split("/").at(-1) === file.name)) {
          key = candidate;
        }
      }
      if (key && s.choices.has(key)) s.add(key, point(e));
      else s.notify("请从素材栏拖入，或先挂载图片所在的原片目录。");
    }}>
    <Stage width={size.w} height={size.h} listening={false}>
      <Layer x={ox} y={oy} scaleX={scale} scaleY={scale} listening={false}>
        <Rect {...props(trim)} fill="white" shadowColor="#160b04" shadowOpacity={0.2} shadowBlur={13} shadowOffsetY={4} />
        <Group {...clip(guides ? outer : trim)}>
          {frames.map(f => <Photo key={f.id} s={s} f={f} />)}
          {s.texts.map(item => {
            const [[x, y], [w, h]] = item.box;
            return <CanvasText key={item.id} x={x} y={y} width={w} height={h} text={item.text}
              fontSize={item.fontSize * 25.4 / 72} fontFamily={s.fonts.family(item)}
              fontStyle={[item.italic && "italic", item.bold && "bold"].filter(Boolean).join(" ") || "normal"}
              fill={item.color} lineHeight={1.2} wrap="word" listening={false} />;
          })}
        </Group>
        {crop && <>
          <Photo s={s} f={crop} unmasked />
          <Rect x={-ox * unit} y={-oy * unit} width={size.w * unit} height={size.h * unit} fill="rgba(0,0,0,.53)" />
          <Rect {...props(rect(crop.box))} fill="white" />
          <Photo s={s} f={crop} />
        </>}
        {guides && <>
          {p.seam && !single && <>
            <Rect x={p.width - p.binding} y={0} width={2 * p.binding} height={p.height} fill="#f1972340" />
            <Line points={[p.width, 0, p.width, p.height]} stroke="#43321e99" strokeWidth={unit} />
          </>}
          {p.grid && grid(p, single).map((r, i) => <Rect key={i} {...props(r)} stroke={cool} opacity={0.78} strokeWidth={unit} />)}
          {p.safe && safeRects(p, single).map((r, i) =>
            <Rect key={i} {...props(r)} stroke={cool} strokeWidth={unit} dash={[4 * unit, 3 * unit]} />)}
          {p.trim && <>
            {p.bleed > 0 && <Rect {...props(outer)} stroke={accent} strokeWidth={unit} opacity={0.8} />}
            <Rect {...props(trim)} stroke="#2226" strokeWidth={unit} />
            {handles(trim).slice(0, 4).map(({ x, y }, i) => {
              const d = p.bleed + 3 * unit, end = d + 9 * unit, sx = x ? 1 : -1, sy = y ? 1 : -1;
              return <Group key={i}>
                <Line points={[x + sx * d, y, x + sx * end, y]} stroke="#8c847c" strokeWidth={unit} />
                <Line points={[x, y + sy * d, x, y + sy * end]} stroke="#8c847c" strokeWidth={unit} />
              </Group>;
            })}
          </>}
        </>}
        {!s.reading && frames.filter(f => s.selected.has(f.id)).map(f => active
          ? <Marks key={f.id} r={rect(f.box)} unit={unit} crop={!!crop} divisions={p.cropGrid ?? 3} />
          : <Rect key={f.id} {...props(rect(f.box))} stroke={accent} strokeWidth={unit * 1.5} />)}
        {!s.reading && activeText &&
          <Rect {...props(rect(activeText.box))} stroke={accent} strokeWidth={unit * 1.2} dash={[4 * unit, 3 * unit]} />}
        {snaps.x !== undefined && <Line points={[snaps.x, -10 * unit, snaps.x, trim.h + 10 * unit]} stroke="#ed357c" strokeWidth={unit} />}
        {snaps.y !== undefined && <Line points={[-10 * unit, snaps.y, trim.w + 10 * unit, snaps.y]} stroke="#ed357c" strokeWidth={unit} />}
      </Layer>
    </Stage>
    {!frames.length && !s.texts.length && !s.reading && s.zoom <= 1 &&
      <div className="board-empty" onPointerDown={e => e.stopPropagation()}>
        {s.choices.size ? <span>双击照片或拖到这里添加</span> : <>
          <Images size={34} strokeWidth={1.5} />
          <strong>从第一张照片开始</strong>
          <span>连接已挂载的原片目录，或先体验示例样书。</span>
          <div className="flex gap-2">
            <button className="primary" onClick={() => s.show("original")}><FolderOpen />连接原片</button>
            <button onClick={() => void s.sample()}>打开示例样书</button>
          </div>
        </>}
      </div>}
  </div>;
}
