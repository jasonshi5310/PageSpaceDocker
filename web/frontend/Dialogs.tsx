import { useEffect, useRef, useState, type ReactNode } from "react";
import { BookOpen, Check, ChevronLeft, ChevronRight, Download, Folder, Plus, Upload, X } from "lucide-react";
import { EDITS, ORIGINALS, SAMPLE, clamp, parseBook, resetFrame, sheetTitle, type Book } from "../shared/book.ts";
import { advice, decimal, targets } from "../shared/dpi.ts";
import { imageURL, request, type Project, type Proof } from "./api.ts";
import type { Editor } from "./editor.ts";
import { Pages, Tool } from "./Navigation.tsx";

function Modal({ s, title, children, wide = false }: { s: Editor; title: string; children: ReactNode; wide?: boolean }) {
  return <div className="scrim" onMouseDown={e => { if (e.target === e.currentTarget && !s.exporting) s.show(); }}>
    <div className={`panel modal ${wide ? "wide" : ""}`} role="dialog" aria-label={title} aria-modal="true">
      <div className="modal-header">
        <h2 className="truncate">{title}</h2>
        <Tool icon={X} label="关闭" disabled={s.exporting} onClick={() => s.show()} />
      </div>
      {children}
    </div>
  </div>;
}

function Projects({ s }: { s: Editor }) {
  const [files, setFiles] = useState<string[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    void request<string[]>("/api/projects").then(setFiles).catch(e => setError(e.message));
  }, []);
  async function open(name: string) {
    try {
      await s.open(await request<Project>(`/api/projects/${encodeURIComponent(name)}`));
    } catch (e) { s.error(e); }
  }
  async function importFile(file?: File) {
    if (!file) return;
    try {
      if (file.size > 16 * 1024 * 1024) throw new Error("请选择 16 MB 以内的工程。");
      const book = parseBook(JSON.parse(await file.text()));
      book.original = book.edited = "";
      await s.open({ book, name: "", revision: null, detached: true }, file.name.replace(/\.photobook$/i, ""));
    } catch (e) { s.error(e); }
  }
  return <Modal s={s} title="打开样书">
    <p className="muted">已挂载的工程目录</p>
    <div className="file-list">
      {error ? <p className="warning">{error}</p> : !files ? "正在读取…" : !files.length ? "暂无已保存的样书"
        : files.map(name => <button key={name} onClick={() => void open(name)}><BookOpen />{name}</button>)}
    </div>
    <hr />
    <p className="muted">从电脑导入时只打开排版副本。照片不会上传，请重新连接原片和精修目录。</p>
    <label className="upload"><Upload size={16} />导入 .photobook
      <input type="file" accept=".photobook" onChange={e => void importFile(e.target.files?.[0])} />
    </label>
  </Modal>;
}

function Save({ s }: { s: Editor }) {
  const [name, setName] = useState(s.title + (s.name ? " 副本" : ""));
  return <Modal s={s} title="另存为">
    <form className="flex flex-col gap-4" onSubmit={async e => {
      e.preventDefault();
      if (await s.save(name.trim())) s.show();
    }}>
      <label>工程名称<input autoFocus className="text-input" value={name} onChange={e => setName(e.target.value)} /></label>
      <p className="muted">保存到已挂载的工程目录。只记录排版和照片引用，不复制照片。</p>
      <button className="primary" disabled={!name.trim() || s.saving}>保存工程</button>
    </form>
  </Modal>;
}

function Folders({ s, edit }: { s: Editor; edit: boolean }) {
  const root = edit ? EDITS : ORIGINALS;
  const [path, setPath] = useState(root);
  const [folders, setFolders] = useState<string[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setFolders([]);
    setError("");
    void request<string[]>(`/api/folders?root=${encodeURIComponent(path)}`).then(list => {
      if (!controller.signal.aborted) setFolders(list);
    }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [path]);
  const choose = (value: string) => void s.chooseFolder(edit ? "edited" : "original", value).catch(e => s.error(e));
  return <Modal s={s} title={`连接${edit ? "精修" : "原片"}目录`}>
    <p className="muted">这里显示 Docker 已挂载的文件夹。要更换根目录，请在 WSL 中修改
      <code> {edit ? "EDITS_DIR" : "ORIGINALS_DIR"} </code>并重新创建容器。</p>
    <div className="flex items-center gap-2">
      <Tool icon={ChevronLeft} label="上级目录" disabled={path === root} onClick={() => setPath(path.slice(0, path.lastIndexOf("/")))} />
      <strong className="break-all">{path}</strong>
    </div>
    <div className="file-list">
      {error && <p className="warning">{error}</p>}
      {!error && !folders.length && <p className="muted">没有子文件夹，可直接使用当前目录。</p>}
      {folders.map(name => <button key={name} onClick={() => setPath(`${path}/${name}`)}><Folder />{name}</button>)}
    </div>
    {edit && s.book.original && s.book.original !== SAMPLE &&
      <button onClick={async () => {
        try {
          const sub = s.book.original + "/精修";
          await request(`/api/folders?root=${encodeURIComponent(sub)}`);
          choose(sub);
        } catch (e) { s.error(e); }
      }}>使用原片目录下的「精修」</button>}
    <div className="control-row">
      <button onClick={() => choose("")}>断开连接</button>
      <button className="primary" disabled={!!error} onClick={() => choose(path)}>使用当前目录</button>
    </div>
  </Modal>;
}

function Versions({ s }: { s: Editor }) {
  const k = s.photo, files = s.groups.get(k) ?? [], choice = s.choices.get(k);
  const usage = s.usage(k);
  return <Modal s={s} title={s.file(k)}>
    <div className="flex items-center gap-2">
      <strong className="warning">{choice?.health ?? "缺图"}</strong>
      <button disabled={!choice?.asset} onClick={() => { s.show(); s.look(k); }}>快速预览</button>
      {s.selected.size === 1 && s.frame?.key !== k && !s.crop && <button disabled={!choice?.asset}
        onClick={() => {
          s.changeFrames(([f]) => { f!.key = k; resetFrame(f!, f!.fit); });
          s.show();
        }}>替换所选图框</button>}
    </div>
    {choice?.candidate && !s.crop &&
      <button className="primary" onClick={() => s.beginReview(k)}>比例已改变 · 逐框检查新版</button>}
    {!!usage.length && <div className="flex flex-wrap gap-2 items-center">
      <span>前往使用页</span>
      {usage.map(i => <button key={i} onClick={() => s.jump(k, i)}>{sheetTitle(s.book, i)}</button>)}
    </div>}
    <hr />
    <strong>指定版本</strong>
    <div className="file-list">
      {files.length === 0 && <span>未找到文件，请重新连接照片目录。</span>}
      {files.map(e => <button key={e.id} disabled={!e.source} onClick={() => s.pin(k, e)}>
        {choice?.asset?.id === e.id && <Check />}
        {e.stamp.edit ? "精修" : "原片"} · {e.stamp.file}
        <span className="ml-auto muted">{e.source ? `${e.source.width} × ${e.source.height}` : e.error || "等待写入"}</span>
      </button>)}
    </div>
    <div className="control-row">
      <button onClick={() => s.pin(k, "fixed")}>固定使用原片</button>
      <button onClick={() => s.pin(k, "auto")}>自动匹配精修图</button>
    </div>
  </Modal>;
}

function DPI({ s }: { s: Editor }) {
  const [issues, setIssues] = useState(false);
  const entries = s.report.sort((a, b) => (a.dpi?.effective ?? Infinity) - (b.dpi?.effective ?? Infinity));
  const filtered = issues ? entries.filter(e => e.state !== "达标") : entries;
  return <Modal s={s} title="全书 DPI 检查" wide>
    <div className="flex flex-wrap items-center gap-3">
      <label>目标 <select aria-label="目标 DPI" value={s.target} onChange={e => {
        s.target = Number(e.target.value);
        localStorage.setItem("targetDPI", String(s.target));
        s.render();
      }}>{targets.map(t => <option key={t} value={t}>{t} DPI</option>)}</select></label>
      <span>{entries.length} 个图框</span>
      <label className="toggle ml-auto">仅看需注意<input type="checkbox" checked={issues} onChange={e => setIssues(e.target.checked)} /></label>
    </div>
    <p className="muted">目标仅用于检查源图，样书 PDF 最高约 300 DPI。{s.crop ? "请先完成或取消裁切再跳转。" : "点击图框可跳转到对应页面。"}</p>
    <div className="file-list dpi-list">
      {!filtered.length && <p>{issues ? "没有需要注意的图框" : "工程中还没有照片"}</p>}
      {filtered.map(item => <button key={`${item.sheet}:${item.frame.id}`} disabled={!!s.crop}
        onClick={() => { s.go(item.sheet); s.select([item.frame.id]); s.fit(); }}>
        <span>{item.title} · #{item.number}</span>
        <span className="truncate">{s.file(item.frame.key)}</span>
        <span className={item.state === "达标" ? "muted" : "warning"}>
          {item.dpi && `${decimal(item.dpi.effective)} DPI · `}{item.state}
        </span>
        <small>{item.dpi && `样书约 ${decimal(item.dpi.proof)} DPI · ${advice(item.frame, item.dpi.effective, s.target)}`}</small>
      </button>)}
    </div>
  </Modal>;
}

function Export({ s }: { s: Editor }) {
  const [name, setName] = useState(s.title);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [output, setOutput] = useState("");
  const snapshot = useRef<Book>(s.book);
  async function run() {
    if (s.exporting || !name.trim()) return;
    s.exporting = true;
    s.render();
    setError("");
    try {
      const result = await request<Proof>("/api/exports", {
        name: name.trim(), target: s.target, book: snapshot.current, confirmed: !!warnings.length,
      });
      if (result.name) setOutput(result.name);
      else setWarnings(result.warnings);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      s.exporting = false;
      s.render();
    }
  }
  return <Modal s={s} title={output ? "样书 PDF 已导出" : "导出样书 PDF"}>
    {output ? <>
      <p>已写入导出目录：<strong>{output}</strong></p>
      <a className="upload" href={`/api/exports/${encodeURIComponent(output)}`} download><Download size={16} />下载 PDF</a>
    </> : <>
      <label>文件名<input className="text-input" value={name} disabled={s.exporting} onChange={e => setName(e.target.value)} /></label>
      <p className="muted">共 {snapshot.current.sheets.length} 页 PDF · 成品尺寸 · sRGB · 最高约 300 DPI。
        封面封底独立，内跨页合成。不含出血和辅助线，同名文件自动编号。</p>
      {warnings.map(text => <p className="warning" key={text}>{text}</p>)}
      {error && <p className="warning" role="alert">{error}</p>}
      <div className="control-row">
        <button disabled={s.exporting} onClick={() => s.show("dpi")}>查看 DPI</button>
        <button className="primary" disabled={s.exporting || !name.trim()} onClick={() => void run()}>
          {s.exporting ? "导出中…" : warnings.length ? "继续导出" : "检查并导出"}
        </button>
      </div>
    </>}
  </Modal>;
}

function PhotoLook({ s }: { s: Editor }) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const start = useRef<{ x: number; y: number } | null>(null);
  const asset = s.asset(s.photo);
  return <div className={`look ${s.hold ? "held" : ""}`} role="dialog" aria-label="照片预览">
    <div className="look-stage" onDoubleClick={() => { setZoom(zoom === 1 ? 2 : 1); setPan({ x: 0, y: 0 }); }}
      onWheel={e => { setZoom(clamp(zoom * Math.exp(-e.deltaY * 0.002), 1, 6)); }}
      onPointerDown={e => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
      }}
      onPointerMove={e => {
        if (!start.current || zoom <= 1) return;
        const b = e.currentTarget.getBoundingClientRect();
        const maxX = b.width * (zoom - 1) / 2, maxY = b.height * (zoom - 1) / 2;
        setPan({ x: clamp(e.clientX - start.current.x, -maxX, maxX), y: clamp(e.clientY - start.current.y, -maxY, maxY) });
      }}
      onLostPointerCapture={() => { start.current = null; }}>
      {asset ? <img src={imageURL(asset.id, zoom > 1 ? "detail" : "view")} alt={s.file(s.photo)} draggable={false}
        style={{ transform: `translate(${zoom > 1 ? pan.x : 0}px, ${zoom > 1 ? pan.y : 0}px) scale(${zoom})` }} />
        : <p>没有可预览的照片，请检查素材目录。</p>}
    </div>
    {!s.hold && <div className="look-close"><Tool icon={X} label="关闭照片预览" onClick={() => s.show()} /></div>}
    <div className="look-footer">
      {!s.hold && <Tool icon={ChevronLeft} label="上一张" disabled={s.lookKeys[0] === s.photo} onClick={() => s.stepPhoto(-1)} />}
      <span className="truncate">{s.file(s.photo)}</span>
      {!s.hold && <>
        <span>{s.lookKeys.indexOf(s.photo) + 1} / {s.lookKeys.length}</span>
        <Tool icon={ChevronRight} label="下一张" disabled={s.lookKeys.at(-1) === s.photo} onClick={() => s.stepPhoto(1)} />
        <button className="primary" disabled={!asset || !!s.crop} onClick={() => s.add(s.photo)}>添加到当前页</button>
      </>}
    </div>
  </div>;
}

export function Dialogs({ s }: { s: Editor }) {
  switch (s.dialog) {
    case "projects": return <Projects s={s} />;
    case "save": return <Save s={s} />;
    case "original":
    case "edited": return <Folders s={s} edit={s.dialog === "edited"} />;
    case "versions": return <Versions s={s} />;
    case "dpi": return <DPI s={s} />;
    case "export": return <Export s={s} />;
    case "look": return <PhotoLook key={s.photo} s={s} />;
    case "overview": return <Modal s={s} title={`整书总览 · ${s.book.sheets.length * 2 - 2} 页`} wide>
      <Pages s={s} overview />
      <div className="flex items-center justify-between">
        <p className="muted">点击跳转，拖动内页调整顺序。封面和封底固定。</p>
        <button onClick={() => s.addSheet()}><Plus />添加空白跨页</button>
      </div>
    </Modal>;
    case "updates": return <Modal s={s} title="本次打开后的精修更新">
      {!s.updates.length && <p className="muted">检测到同名精修图后，相关页码会显示在这里。</p>}
      {s.updates.map(({ key, time }, index) => <div className="flex flex-wrap items-center gap-2" key={index}>
        <span className="muted">{time}</span><strong>{s.file(key)}</strong>
        {s.usage(key).map(i => <button key={i} onClick={() => s.jump(key, i)}>{sheetTitle(s.book, i)}</button>)}
      </div>)}
    </Modal>;
    default: return null;
  }
}
