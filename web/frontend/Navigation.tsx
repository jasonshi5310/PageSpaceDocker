import { useEffect, useRef, type ReactNode } from "react";
import {
  AlertTriangle, BookOpen, ChevronDown, ChevronLeft, ChevronRight, CircleCheck,
  CopyPlus, Crop, FileDown, FilePlus2, FolderOpen, Frame as FrameIcon, Grid2X2, History,
  LayoutGrid, Lock, Magnet, Maximize, Monitor, Moon, PanelBottom, PanelLeft, PanelRight,
  Play, Plus, Redo2, Save, SaveAll, Scan, Sun, Target, Trash2, Type, Undo2, Unlock, X,
  ZoomIn, ZoomOut, type LucideIcon,
} from "lucide-react";
import { isSingle, portableCopy, sheetTitle, type Book } from "../shared/book.ts";
import { decimal } from "../shared/dpi.ts";
import { page, rect, rendered } from "../shared/layout.ts";
import { ratio } from "../shared/library.ts";
import { imageURL } from "./api.ts";
import type { Editor } from "./editor.ts";

export function Tool({ icon: Icon, label, active, disabled, onClick, children }: {
  icon: LucideIcon; label: string; active?: boolean; disabled?: boolean; children?: ReactNode; onClick: () => void;
}) {
  return <button type="button" title={label} aria-label={label} aria-pressed={active}
    className={`tool ${children ? "with-text" : ""}`} disabled={disabled} onClick={onClick}>
    <Icon size={18} strokeWidth={1.8} />{children}
  </button>;
}

function download(book: Book, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(book, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name + ".photobook";
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ProjectMenu({ s }: { s: Editor }) {
  const menu = useRef<HTMLDetailsElement>(null);
  return <details ref={menu} className="project-menu" onBlur={e => {
    if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
  }}>
    <summary title={s.name || s.title}>
      <BookOpen size={21} /> <span className="truncate">{s.title}</span><ChevronDown size={14} />
    </summary>
    <div className="popup" onClick={() => { menu.current!.open = false; }}>
      <button onClick={() => void s.open()}><FilePlus2 />新建样书<kbd>Ctrl N</kbd></button>
      <button onClick={() => s.show("projects")}><FolderOpen />打开或导入工程<kbd>Ctrl O</kbd></button>
      <button onClick={() => void s.sample()}><BookOpen />打开示例样书</button>
      <hr />
      <button onClick={() => s.saveCommand()}><Save />保存<kbd>Ctrl S</kbd></button>
      <button onClick={() => s.saveCommand(true)}><SaveAll />另存为<kbd>Ctrl ⇧ S</kbd></button>
      <button onClick={() => { s.finishCrop(true); download(s.book, s.title); }}><FileDown />下载完整工程</button>
      <button onClick={() => {
        s.finishCrop(true);
        download(portableCopy(s.book), s.title + " 无路径副本");
        s.notify("已导出无路径副本，仍包含已用照片的文件名。");
      }}><FileDown />导出无路径工程副本</button>
      <hr />
      <button onClick={() => s.show("original")}><FolderOpen />连接原片目录</button>
      <button onClick={() => s.show("edited")}><FolderOpen />连接精修目录</button>
      <button onClick={() => s.show("overview")}><LayoutGrid />整书总览<kbd>Ctrl ⇧ O</kbd></button>
      <button onClick={() => s.show("dpi")}><Scan />全书 DPI 检查<kbd>Ctrl ⇧ I</kbd></button>
      <button onClick={() => { s.finishCrop(true); s.show("export"); }}><FileDown />导出样书 PDF<kbd>Ctrl E</kbd></button>
    </div>
  </details>;
}

export function DPIButton({ s }: { s: Editor }) {
  const report = s.report;
  const selected = s.selected.size === 1 && s.frame;
  const item = selected ? report.find(e => e.sheet === s.i && e.frame.id === selected.id)
    : report.filter(e => e.dpi).sort((a, b) => a.dpi!.effective - b.dpi!.effective)[0];
  const warning = item && item.state !== "达标";
  return <button className={`pill dpi-pill ${warning ? "warning" : ""}`} title="全书 DPI 检查 · Ctrl+Shift+I"
    disabled={!!s.review} onClick={() => s.show("dpi")}>
    {warning ? <AlertTriangle /> : item ? <CircleCheck /> : <Scan />}
    {item?.dpi ? `${decimal(item.dpi.effective)} DPI` : item?.state ?? "DPI 检查"}
  </button>;
}

export function TopBar({ s }: { s: Editor }) {
  if (s.review) return <header className="topbar review-bar">
    <strong>新版取景复查</strong><span className="truncate">{s.review.asset.stamp.file}</span>
    <span>{s.review.index + 1} / {s.review.refs.length}</span>
    <button className="ml-auto" onClick={() => void s.endReview(false)}>取消</button>
    <button className="primary" onClick={() => void s.endReview(true)}>整本应用新版</button>
  </header>;
  return <header className="topbar">
    <div className="pill project-pill">
      <ProjectMenu s={s} />
      <button className={`save-status ${s.failed ? "warning" : ""}`} title="保存 · Ctrl+S" onClick={() => s.saveCommand()}>
        {s.failed ? "保存失败" : s.saving || s.dirty ? "保存中" : s.name ? "已保存" : "另存为"}
      </button>
    </div>
    <div className="flex-1" />
    <div className="pill">
      <Tool icon={Undo2} label="撤销 · Ctrl+Z" disabled={!s.undo.length && !s.crop} onClick={() => s.history(false)} />
      <Tool icon={Redo2} label="重做 · Ctrl+Y" disabled={!s.redo.length} onClick={() => s.history(true)} />
    </div>
    <div className="pill">
      <Tool icon={PanelLeft} label="素材栏" active={s.showLibrary} onClick={() => s.togglePanel("library")} />
      <Tool icon={PanelBottom} label="页序栏" active={s.strip} onClick={() => { s.strip = !s.strip; s.render(); }} />
      <i className="separator" />
      <Tool icon={FrameIcon} label="辅助线 · G" active={s.paper.guides} onClick={() => s.toggle("guides")} />
      <Tool icon={Grid2X2} label="网格 · Shift+G" active={s.paper.guides && s.paper.grid} onClick={() => s.toggle("grid")} />
      <Tool icon={Magnet} label="吸附 · S" active={s.paper.snap} onClick={() => s.toggle("snap")} />
      <i className="separator" />
      <Tool icon={PanelRight} label="检查器" active={s.showInspector} onClick={() => s.togglePanel("inspector")} />
      <Tool icon={Maximize} label="专注编辑 · Tab" onClick={() => { s.focus = true; s.render(); }} />
      <Tool icon={History} label="换图记录" onClick={() => s.show("updates")} />
    </div>
    <div className="pill">
      <Tool icon={s.theme === "dark" ? Moon : s.theme === "light" ? Sun : Monitor}
        label={`外观：${s.theme === "dark" ? "深色" : s.theme === "light" ? "浅色" : "跟随系统"}，点击切换`}
        onClick={() => {
          s.theme = s.theme === "system" ? "light" : s.theme === "light" ? "dark" : "system";
          localStorage.setItem("appearance", s.theme);
          s.render();
        }} />
    </div>
    <DPIButton s={s} />
    <button className="pill top-action" title="翻阅 · 空格" onClick={() => s.preview()}><Play /><span>翻阅</span></button>
    <button className="pill primary top-action" title="导出 PDF · Ctrl+E"
      onClick={() => { s.finishCrop(true); s.show("export"); }}><FileDown /><span>导出 PDF</span></button>
  </header>;
}

export function CanvasHeader({ s }: { s: Editor }) {
  const f = s.selected.size === 1 ? s.frame : undefined;
  return <div className="canvas-header">
    {s.focus && <button className="pill" onClick={() => { s.focus = false; s.render(); }}><X />退出专注</button>}
    <div className="pill">
      <Tool icon={ChevronLeft} disabled={!s.i || !!s.review} label="上一跨页" onClick={() => s.go(s.i - 1)} />
      <button className="page-title" disabled={!!s.review} onClick={() => s.show("overview")}>{sheetTitle(s.working, s.i)}</button>
      <Tool icon={ChevronRight} label="下一跨页" disabled={s.i === s.book.sheets.length - 1 || !!s.review} onClick={() => s.go(s.i + 1)} />
      {f && <span className="dimensions">{f.box[1].map(n => n.toFixed(1)).join(" × ")} mm</span>}
    </div>
    <div className="flex-1" />
    {s.focus && <DPIButton s={s} />}
    <button className="pill top-action" title="添加文字" disabled={s.locked || !!s.crop}
      onClick={() => s.addText()}><Type /><span>添加文字</span></button>
    {s.crop && !s.review && <div className="pill crop-ok">
      <button onClick={() => s.finishCrop(false)}>取消</button>
      <button className="primary" onClick={() => s.finishCrop(true)}>完成</button>
    </div>}
    <div className="pill">
      {f && !s.crop && <>
        <Tool icon={f.keepRatio === false ? Unlock : Lock} label="锁定纵横比" active={f.keepRatio !== false}
          onClick={() => s.changeFrames(([x]) => { x!.keepRatio = x!.keepRatio === false; })} />
        <Tool icon={Crop} label="裁切 · Enter" onClick={() => s.startCrop()} />
        <Tool icon={Target} label="定位所选 · Ctrl+1" onClick={() => s.reveal()} />
        <i className="separator" />
      </>}
      <Tool icon={ZoomOut} label="缩小画布" onClick={() => s.zoomAt(1 / 1.25)} />
      <button className="zoom-label" title="适合窗口 · Ctrl+0" onClick={() => s.fit()}>
        {s.zoom === 1 ? "适合窗口" : `${Math.round(s.zoom * 100)}%`}
      </button>
      <Tool icon={ZoomIn} label="放大画布" onClick={() => s.zoomAt(1.25)} />
    </div>
  </div>;
}

function Thumbnail({ s, index }: { s: Editor; index: number }) {
  const trim = page(s.paper, isSingle(s.book, index));
  const pct = (n: number) => `${100 * n}%`;
  return <span className="mini-page" style={{ aspectRatio: `${trim.w}/${trim.h}` }}>
    {s.book.sheets[index]!.frames.map(f => {
      const b = rect(f.box), src = s.asset(f.key);
      const img = rendered(f, ratio(s.source(f.key)));
      return <span key={f.id} style={{
        left: pct(b.x / trim.w), top: pct(b.y / trim.h), width: pct(b.w / trim.w), height: pct(b.h / trim.h),
        backgroundColor: src ? undefined : "#dedede",
      }}>
        {src && <img draggable={false} loading="lazy" alt="" src={imageURL(src.id, "thumb")} style={{
          left: pct((img.x - b.x) / b.w), top: pct((img.y - b.y) / b.h),
          width: pct(img.w / b.w), height: pct(img.h / b.h),
        }} />}
      </span>;
    })}
    {s.book.sheets[index]!.texts.map(item => {
      const [[x, y], [w, h]] = item.box;
      return <span key={item.id} className="mini-text" style={{
        left: pct(x / trim.w), top: pct(y / trim.h), width: pct(w / trim.w), height: pct(h / trim.h),
        color: item.color, fontFamily: s.fonts.family(item),
        fontWeight: item.bold ? "bold" : "normal", fontStyle: item.italic ? "italic" : undefined,
      }}>{item.text}</span>;
    })}
  </span>;
}

export function Pages({ s, overview = false }: { s: Editor; overview?: boolean }) {
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selected.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [s.i, s.sheet.id, s.book.sheets.length]);
  const list = <div className={overview ? "overview-list" : "strip-list"}>
    {s.book.sheets.map((sheet, i) => {
      const single = isSingle(s.book, i);
      return <button key={sheet.id} className="page-cell" aria-current={i === s.i}
        ref={i === s.i ? selected : undefined} onClick={() => s.go(i)} draggable={!single}
        onDragStart={e => e.dataTransfer.setData("application/x-pagespace-sheet", sheet.id)}
        onDragOver={e => { if (!single) e.preventDefault(); }} onDrop={e => {
          e.preventDefault();
          const id = e.dataTransfer.getData("application/x-pagespace-sheet");
          const from = s.book.sheets.findIndex(item => item.id === id);
          if (from >= 0) s.moveSheet(from, i);
        }}>
        <Thumbnail s={s} index={i} />
        <span>{sheetTitle(s.book, i)}</span>
      </button>;
    })}
  </div>;
  if (overview) return list;
  return <div className="strip panel">
    <Tool icon={LayoutGrid} label="整书总览" onClick={() => s.show("overview")} />
    {list}
    <Tool icon={Plus} label="添加空白跨页" onClick={() => s.addSheet()} />
    <Tool icon={CopyPlus} label="复制当前跨页" disabled={s.single} onClick={() => s.addSheet(true)} />
    <Tool icon={Trash2} label="删除当前跨页" disabled={s.single} onClick={() => s.deleteSheet()} />
    <Tool icon={ChevronDown} label="收起页序栏" onClick={() => { s.strip = false; s.render(); }} />
  </div>;
}
