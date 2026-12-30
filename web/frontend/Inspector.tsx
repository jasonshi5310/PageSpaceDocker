import { useEffect, useState } from "react";
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal,
  AlignStartVertical, Bold, ChevronDown, Crop, Italic, Lock, Unlock, X, type LucideIcon,
} from "lucide-react";
import { clamp, resetFrame, type Frame, type Paper, type TextBox } from "../shared/book.ts";
import { albumFonts, fontSchema, isAlbumFont, isSystemFont, systemFonts } from "../shared/fonts.ts";
import { advice, decimal } from "../shared/dpi.ts";
import { box, page, resize, type Alignment, type Side } from "../shared/layout.ts";
import { ratio } from "../shared/library.ts";
import type { Editor } from "./editor.ts";
import { Tool } from "./Navigation.tsx";

function Field({ label, n, change }: { label: string; n: number; change: (n: number) => void }) {
  const value = String(Number(n.toFixed(2)));
  const [draft, setDraft] = useState<string>();
  return <label className="field"><span>{label}</span>
    <input aria-label={label} type="number" step="any" value={draft ?? value}
      onChange={e => setDraft(e.target.value)}
      onKeyDown={e => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") { e.currentTarget.value = value; e.currentTarget.blur(); }
      }}
      onBlur={e => {
        const next = e.target.valueAsNumber;
        setDraft(undefined);
        if (Number.isFinite(next) && next !== Number(value)) change(next);
      }} />
  </label>;
}

function Toggle({ s, field, text }: {
  s: Editor; field: "grid" | "safe" | "snap" | "trim" | "seam"; text: string;
}) {
  return <label className="toggle">{text}
    <input type="checkbox" checked={s.paper[field]} onChange={() => s.toggle(field)} />
  </label>;
}

function PaperSettings({ s }: { s: Editor }) {
  const p = s.paper;
  const mm = (label: string, key: keyof Pick<Paper, "width" | "height" | "bleed" | "binding" | "margin" | "gap" | "cols" | "rows">) =>
    <Field label={label} n={p[key]} change={v => s.paperChange({ [key]: v })} />;
  return <>
    <div className="subhead">单页尺寸 <span>mm</span></div>
    <div className="control-row">{mm("宽", "width")}{mm("高", "height")}</div>
    <div className="control-row">
      {([["A5", 148, 210], ["B5", 182, 257], ["A4", 210, 297], ["方形", 200, 200]] as const).map(([label, width, height]) =>
        <button key={label} aria-pressed={p.width === width && p.height === height}
          onClick={() => s.paperChange({ width, height })}>{label}</button>)}
    </div>
    <button onClick={() => s.paperChange({ width: p.height, height: p.width })}>宽高互换</button>
    <div className="control-row">{mm("出血", "bleed")}{mm("安全", "margin")}</div>
    {mm("中缝每侧遮挡", "binding")}
    <hr />
    <div className="subhead">辅助线 <span>G</span></div>
    <Toggle s={s} field="trim" text="裁切和出血线" />
    <Toggle s={s} field="safe" text="安全边距" />
    <Toggle s={s} field="seam" text="中缝和遮挡区" />
    {!p.guides && <button onClick={() => s.toggle("guides")}>显示已启用的辅助线</button>}
    <hr />
    <div className="subhead">版面网格 <span>每页</span></div>
    <Toggle s={s} field="grid" text="显示网格" />
    <div className="control-row">
      {([2, 3] as const).map(n => <button key={n} aria-pressed={p.cols === n && p.rows === n}
        onClick={() => s.paperChange({ cols: n, rows: n, guides: true, grid: true })}>
        {n === 2 ? "四宫格" : "九宫格"}</button>)}
    </div>
    <div className="control-row">{mm("列", "cols")}{mm("行", "rows")}</div>
    {mm("网格间距 mm", "gap")}
    <Toggle s={s} field="snap" text="智能吸附" />
    <hr />
    <p className="muted">按住素材预览，双击或拖入画布添加。拖动圆形手柄缩放，双击画布上的照片调整取景。</p>
  </>;
}

function ImageMode({ s }: { s: Editor }) {
  return <div className="control-row">
    <button onClick={() => s.changeFrames(([f]) => resetFrame(f!))}>填满</button>
    <button onClick={() => s.changeFrames(([f]) => resetFrame(f!, true))}>完整显示</button>
    <button onClick={() => s.changeFrames(([f]) => { f!.focus = [0.5, 0.5]; })}>图内居中</button>
  </div>;
}

const fontSamples = { 中文: "夏日海边", 英文: "Summer Days", 日文: "あの夏の写真", 自定义: "写真 · Summer" };

function TextSettings({ s, item }: { s: Editor; item: TextBox }) {
  const [value, setValue] = useState(item.text);
  const { catalog, scanning } = s.fonts;
  const group = isAlbumFont(item.font) ? albumFonts[item.font].group : isSystemFont(item.font) ? "中文" : "自定义";
  const missing = item.font.startsWith("custom-") && !catalog?.fonts.some(f => f.id === item.font);
  useEffect(() => setValue(item.text), [item.id, item.text]);
  return <>
    <div className="subhead">文本内容</div>
    <textarea aria-label="文本内容" maxLength={2000} value={value}
      onChange={e => {
        setValue(e.target.value);
        s.previewText(item.id, { text: e.target.value });
      }}
      onBlur={() => s.updateText(item.id, { text: value })} />
    <Field label="字号 pt" n={item.fontSize}
      change={fontSize => s.updateText(item.id, { fontSize: clamp(fontSize, 1, 144) })} />
    <label className="field"><span>字体</span>
      <select aria-label="字体" value={item.font}
        onChange={e => s.updateText(item.id, { font: fontSchema.parse(e.target.value) })}>
        {missing && <option disabled value={item.font}>{scanning ? "正在读取字体…" : "自定义字体缺失"}</option>}
        {["中文", "英文", "日文"].map(language => <optgroup key={language} label={language}>
          {language === "中文" && Object.entries(systemFonts).map(([id, font]) =>
            <option key={id} value={id}>{font.label}</option>)}
          {Object.entries(albumFonts).filter(([, font]) => font.group === language).map(([id, font]) =>
            <option key={id} value={id}>{font.label}</option>)}
        </optgroup>)}
        {!!catalog?.fonts.length && <optgroup label="自定义">
          {catalog.fonts.map(font => <option key={font.id} value={font.id}>{font.label}</option>)}
        </optgroup>}
      </select>
    </label>
    {!missing && <div className="font-sample" title="字体预览" style={{
      fontFamily: s.fonts.family(item), fontWeight: item.bold ? "bold" : "normal", fontStyle: item.italic ? "italic" : "normal",
    }}>{fontSamples[group]}</div>}
    <div className="control-row">
      <Tool icon={Bold} label="加粗" active={item.bold}
        onClick={() => s.updateText(item.id, { bold: !item.bold })}>加粗</Tool>
      <Tool icon={Italic} label="斜体" active={item.italic}
        onClick={() => s.updateText(item.id, { italic: !item.italic })}>斜体</Tool>
    </div>
    <label className="field"><span>颜色</span>
      <input aria-label="文字颜色" type="color" value={item.color}
        onChange={e => s.updateText(item.id, { color: e.target.value })} />
    </label>
    <p className="muted">拖动文字可调整位置。</p>
    <div className="subhead">自定义字体
      <button className="link" disabled={scanning} onClick={() => void s.fonts.refresh(s)}>
        {scanning ? "读取中…" : "刷新字体"}
      </button>
    </div>
    <p className="muted">将字体包解压到 data/fonts，再刷新字体。支持 TTF、OTF，已读取 {catalog?.fonts.length ?? 0} 款。</p>
    {missing && !scanning && <p role="alert">请放回原字体或改选其他字体，当前仅为替代预览。</p>}
    <button onClick={() => s.deleteText(item.id)}>删除文字</button>
  </>;
}

function CropSettings({ s }: { s: Editor }) {
  const c = s.crop!, f = c.draft;
  const [w, setW] = useState(4), [h, setH] = useState(3);
  const native = ratio(s.source(f.key)), paper = s.paper.width / s.paper.height;
  const presets = ["1:1", "4:5", "3:4", "2:3", "5:4", "4:3", "3:2", "16:9", "9:16", "5:7", "7:5", "2:1"];
  const options: Record<string, number | undefined> = {
    自由: undefined, 原图: native, 单页: paper, 跨页: 2 * paper, 当前: undefined,
  };
  for (const name of presets) {
    const [x, y] = name.split(":").map(Number);
    options[name] = x! / y!;
  }
  return <>
    <div className="subhead">裁切范围 <span>{f.box[1].map(n => n.toFixed(1)).join(" × ")} mm</span></div>
    <div className="control-row">
      <select value={c.aspect} aria-label="裁切比例" onChange={e => s.aspect(e.target.value, options[e.target.value])}>
        {Object.keys(options).map(name => <option key={name}>{name}</option>)}
        {!Object.hasOwn(options, c.aspect) && <option>{c.aspect}</option>}
      </select>
      <button onClick={() => s.aspect("宽高互换", f.box[1][1] / f.box[1][0])}>宽高互换</button>
    </div>
    <div className="control-row">
      <Field label="横" n={w} change={setW} /><Field label="纵" n={h} change={setH} />
      <button onClick={() => w > 0 && h > 0 ? s.aspect(`${w}:${h}`, w / h) : s.notify("请输入正数。")}>应用</button>
    </div>
    {!s.review && <>
      <Toggle s={s} field="grid" text="版面网格" /><Toggle s={s} field="snap" text="智能吸附" />
      <div className="subhead">构图线 <span>裁切框内</span></div>
      <div className="control-row">
        {([2, 3] as const).map(n => <button key={n} aria-pressed={(s.paper.cropGrid ?? 3) === n}
          onClick={() => s.paperChange({ cropGrid: n })}>{n === 2 ? "四宫格" : "九宫格"}</button>)}
      </div>
    </>}
    <p className="muted">拖四边或四角裁切，拖框内移动照片。滚轮调整取景。</p>
    <label className="flex items-center gap-3">
      <input type="range" aria-label="框内缩放" min={1} max={12} step={0.01} value={f.zoom}
        onChange={e => s.changeFrames(([item]) => { item!.zoom = e.target.valueAsNumber; })} />
      {Math.round(f.zoom * 100)}%
    </label>
    <ImageMode s={s} />
    <button onClick={() => s.resetCrop()}>重置本次裁切</button>
    {s.review ? <>
      <div className="subhead">新版取景复查 <span>{s.review.index + 1} / {s.review.refs.length}</span></div>
      <div className="control-row">
        <button disabled={!s.review.index} onClick={() => s.reviewAt(s.review!.index - 1)}>上一处</button>
        <button disabled={s.review.index === s.review.refs.length - 1} onClick={() => s.reviewAt(s.review!.index + 1)}>下一处</button>
      </div>
    </> : <div className="control-row">
      <button onClick={() => s.finishCrop(false)}>取消 · Esc</button>
      <button className="primary" onClick={() => s.finishCrop(true)}>完成 · Enter</button>
    </div>}
  </>;
}

const alignments: [Alignment, string, LucideIcon][] = [
  ["left", "左对齐", AlignStartVertical], ["cx", "水平居中", AlignCenterVertical], ["right", "右对齐", AlignEndVertical],
  ["top", "顶对齐", AlignStartHorizontal], ["cy", "垂直居中", AlignCenterHorizontal], ["bottom", "底对齐", AlignEndHorizontal],
];

function FrameSettings({ s, f }: { s: Editor; f: Frame }) {
  const locked = f.keepRatio !== false;
  function field(name: string, row: 0 | 1, axis: 0 | 1) {
    return <Field label={name} n={f.box[row][axis]} change={v => s.changeFrames(([frame]) => {
      if (!frame) return;
      if (row === 0) frame.box[0][axis] = clamp(v, -10000, 10000);
      else {
        const delta = v - frame.box[1][axis];
        const next = resize(frame, axis === 0 ? 5 : 6, axis === 0 ? delta : 0, axis === 1 ? delta : 0, locked).frame;
        next.box[0] = frame.box[0];
        Object.assign(frame, next);
      }
    })} />;
  }
  function fill(side: Side) {
    s.changeFrames(([frame]) => {
      frame!.box = box(page(s.paper, s.single, side, true));
      resetFrame(frame!);
    });
  }
  return <>
    <div className="subhead">图框 <span>mm</span></div>
    <button className="lock-row" aria-pressed={locked}
      onClick={() => s.changeFrames(([frame]) => { frame!.keepRatio = !locked; })}>
      {locked ? <Lock /> : <Unlock />}锁定纵横比<span className="ml-auto">{locked ? "已锁定" : "自由拉伸"}</span>
    </button>
    {Math.abs((f.stretch ?? 1) - 1) > 1e-5 && <button onClick={() => s.changeFrames(([frame]) => {
      const [[x, y], [w, h]] = frame!.box;
      const height = h * (frame!.stretch ?? 1);
      frame!.box = [[x, y + (h - height) / 2], [w, height]];
      delete frame!.stretch;
      frame!.keepRatio = true;
    })}>还原照片比例</button>}
    <div className="control-row">{field("X", 0, 0)}{field("Y", 0, 1)}</div>
    <div className="control-row">{field("宽", 1, 0)}{field("高", 1, 1)}</div>
    <div className="control-row">
      {!s.single && <><button onClick={() => fill("left")}>左满版</button><button onClick={() => fill("right")}>右满版</button></>}
      <button onClick={() => fill("spread")}>{s.single ? "单页满版" : "跨页满版"}</button>
    </div>
    <hr />
    <div className="subhead">照片</div>
    <ImageMode s={s} />
    <button onClick={() => s.startCrop()}><Crop />调整裁切</button>
  </>;
}

function AlignmentTools({ s }: { s: Editor }) {
  const options: [Side | "selection", string][] = [["spread", s.single ? "单页" : "跨页"]];
  if (!s.single) options.unshift(["left", "左页"], ["right", "右页"]);
  if (s.selected.size > 1) options.push(["selection", "所选"]);
  return <>
    <hr />
    <div className="subhead">对齐参考</div>
    <div className="control-row">
      {options.map(([kind, text]) => <button key={kind} aria-pressed={s.alignTarget === kind}
        onClick={() => { s.alignTarget = kind; s.render(); }}>{text}</button>)}
    </div>
    <div className="control-row align-tools">
      {alignments.map(([op, text, icon]) => <Tool key={op} label={text} icon={icon} onClick={() => s.align(op)} />)}
    </div>
    {s.selected.size > 1 && <div className="control-row">
      <button disabled={s.selected.size < 3} onClick={() => s.align("spaceX")}>水平等距</button>
      <button disabled={s.selected.size < 3} onClick={() => s.align("spaceY")}>垂直等距</button>
    </div>}
    <div className="control-row">
      <button onClick={() => s.layer("front")}>置于顶层</button>
      <button onClick={() => s.layer("back")}>置于底层</button>
    </div>
    <div className="control-row">
      <button onClick={() => s.duplicate()}>复制图框</button>
      <button onClick={() => s.layer("delete")}>删除</button>
    </div>
    <button className="link" onClick={() => s.select([])}>返回版面设置</button>
  </>;
}

export function Inspector({ s }: { s: Editor }) {
  const f = s.frame, one = !!f && s.selected.size === 1;
  const text = s.selectedText;
  const item = one ? s.report.find(row => row.sheet === s.i && row.frame.id === f.id) : undefined;
  const health = f && s.choices.get(f.key)?.health;
  const label = text ? "文本" : !f ? "版面设置"
    : one ? s.file(f.key).split("/").at(-1)!.replace(/\.[^.]+$/, "") : `${s.selected.size} 个图框`;
  return <aside className="panel inspector">
    <div className="panel-header">
      <h2 className="truncate flex-1" title={label}>{label}</h2>
      {one && !s.review && <button className="link" onClick={() => s.show("versions", f.key)}>{health}<ChevronDown /></button>}
      {!s.review && <Tool icon={X} label="收起检查器" onClick={() => { s.inspector = false; s.render(); }} />}
    </div>
    <div className="settings" key={f?.id ?? text?.id ?? "paper"}>
      {item && <button className={`resolution ${item.state === "达标" ? "good" : ""}`}
        disabled={!!s.review} onClick={() => s.show("dpi")}>
        <strong>{item.dpi ? decimal(item.dpi.effective) + " DPI" : "—"} <span>{item.state}</span></strong>
        {item.dpi && item.src ? <>
          <span>{item.src.width} × {item.src.height} px · 样书约 {decimal(item.dpi.proof)} DPI</span>
          <span>目标 {s.target} · {advice(item.frame, item.dpi.effective, s.target)}</span>
        </> : <span>{item.state === "页外" ? "照片未进入成品范围" : "请检查素材链接"}</span>}
      </button>}
      {one && health === "待检查" && !s.review && <button onClick={() => s.beginReview(f.key)}>检查新版取景</button>}
      {text ? <TextSettings key={text.id} s={s} item={text} />
        : !f ? <PaperSettings s={s} /> : s.crop ? <CropSettings s={s} /> : <>
        {one && <FrameSettings s={s} f={f} />}
        <AlignmentTools s={s} />
      </>}
      {!s.crop && s.frames.length > 0 && <details>
        <summary>本页图框 · {s.frames.length}</summary>
        {s.frames.map((frame, i) => <button key={frame.id} className="frame-ref"
          onClick={() => s.select([frame.id])}>{i + 1} · {s.file(frame.key)}</button>)}
      </details>}
    </div>
  </aside>;
}
