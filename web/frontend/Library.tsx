import { memo, useEffect, useMemo, useRef } from "react";
import { Ellipsis, Eye, FolderOpen, FolderSync, ImageOff, RefreshCw, Search, X } from "lucide-react";
import { EDITS, ORIGINALS, SAMPLE, sheetTitle } from "../shared/book.ts";
import { needsAttention, type Choice } from "../shared/library.ts";
import { imageURL } from "./api.ts";
import type { Editor, Filter } from "./editor.ts";
import { Tool } from "./Navigation.tsx";

export function folderTitle(root: string) {
  if (!root) return "未连接";
  if (root === SAMPLE) return "示例照片";
  if (root === ORIGINALS) return "原片根目录";
  if (root === EDITS) return "精修根目录";
  return root.split("/").at(-1);
}

const Tile = memo(function Tile({ s, name, choice, usage }: {
  s: Editor; name: string; choice: Choice; usage: string;
}) {
  const timer = useRef<number | undefined>(undefined);
  const asset = choice.asset;
  const label = s.file(name).split("/").at(-1)!.replace(/\.[^.]+$/, "");
  function release() {
    clearTimeout(timer.current);
    if (s.hold && s.photo === name) s.show();
    window.removeEventListener("pointerup", release);
    window.removeEventListener("blur", release);
  }
  useEffect(() => release, []);
  return <div className="photo-tile" onContextMenu={e => { e.preventDefault(); s.show("versions", name); }}
    onMouseEnter={() => { s.hover = name; }} onMouseLeave={() => { s.hover = ""; }}>
    <button className="photo-image" aria-label={`添加 ${label}`} title={`${s.file(name)} · ${choice.health} · 双击或拖入添加`}
      draggable={!!asset && !s.crop} onDragStart={e => {
        release();
        e.dataTransfer.setData("application/x-pagespace-photo", name);
        e.dataTransfer.effectAllowed = "copy";
      }}
      onDoubleClick={() => s.add(name)} onKeyDown={e => { if (e.key === "Enter") s.add(name); }}
      onPointerDown={e => {
        if (e.button || !asset || e.detail > 1) return;
        timer.current = window.setTimeout(() => s.look(name, true), 220);
        window.addEventListener("pointerup", release);
        window.addEventListener("blur", release);
      }}>
      {asset ? <img alt={label} src={imageURL(asset.id, "thumb")} loading="lazy" draggable={false}
        onError={() => s.notify(`无法载入缩略图：${label}`)} /> : <ImageOff />}
      {usage && <span className="usage" title={usage}>{usage.length > 9 ? `${s.usage(name).length} 处` : usage}</span>}
      {choice.health !== "原片" && <span className={`health ${needsAttention(choice.health) ? "issue" : ""}`}>{choice.health}</span>}
    </button>
    <div className="tile-footer">
      <button className="photo-name" title="快速预览" onClick={() => s.look(name)}>
        <span className="truncate">{label}</span><Eye size={13} />
      </button>
      <Tool icon={Ellipsis} label={`${label} 照片菜单`} onClick={() => s.show("versions", name)} />
    </div>
  </div>;
});

export function Library({ s }: { s: Editor }) {
  const filtered = useMemo(() => s.filtered(), [s, s.choices, s.filter, s.search, s.book.sheets]);
  const usage = useMemo(() => {
    const map = new Map<string, string>();
    s.book.sheets.forEach((sheet, i) => {
      for (const key of new Set(sheet.frames.map(f => f.key))) {
        const refs = sheet.frames.filter(f => f.key === key);
        const left = refs.some(f => f.box[0][0] < s.book.paper.width);
        const right = refs.some(f => f.box[0][0] + f.box[1][0] > s.book.paper.width);
        const page = !i || i === s.book.sheets.length - 1 || (left && right)
          ? sheetTitle(s.book, i) : String(i * 2 + (right ? 1 : 0));
        map.set(key, [map.get(key), page].filter(Boolean).join("、"));
      }
    });
    return map;
  }, [s, s.book.sheets, s.book.paper.width]);
  return <aside className="panel library">
    <div className="panel-header">
      <h2>照片</h2><span className="muted">{s.choices.size}</span>
      <div className="flex-1" />
      <Tool icon={RefreshCw} label="刷新照片 · Ctrl+R" onClick={() => s.refresh()} disabled={s.scanning} />
      <Tool icon={X} label="收起照片" onClick={() => { s.library = false; s.render(); }} />
    </div>
    <label className="search-box"><Search size={16} />
      <input type="search" placeholder="搜索文件名" aria-label="搜索文件名" value={s.search}
        onChange={e => { s.search = e.target.value; s.render(); }} />
    </label>
    <div className="filter-row">
      <select aria-label="筛选照片" value={s.filter} onChange={e => { s.filter = e.target.value as Filter; s.render(); }}>
        {["全部", "未使用", "已用未精修", "待处理"].map(x => <option key={x}>{x}</option>)}
      </select>
      <span className="muted">{filtered.length === s.choices.size ? `已用 ${usage.size}` : `${filtered.length} 项`}</span>
    </div>
    <div className="tiles">
      {filtered.map(k => <Tile key={k} name={k} s={s} choice={s.choices.get(k)!} usage={usage.get(k) ?? ""} />)}
      {!filtered.length && <div className="tile-empty">
        {s.scanning ? "正在扫描照片…" : s.choices.size
          ? <button onClick={() => { s.search = ""; s.filter = "全部"; s.render(); }}>无匹配照片 · 重置筛选</button>
          : <>原片目录中暂无照片<br />支持 HEIC、JPEG、PNG、TIFF</>}
      </div>}
    </div>
    <div className="library-folders">
      <button title="连接原片目录" onClick={() => s.show("original")}>
        <FolderOpen />原片 <span className="truncate">{folderTitle(s.book.original)}</span>
      </button>
      <button title="连接精修目录" onClick={() => s.show("edited")}>
        <FolderSync />精修 <span className="truncate">{folderTitle(s.book.edited)}</span>
      </button>
    </div>
  </aside>;
}
