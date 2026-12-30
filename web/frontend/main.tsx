import { useEffect, useReducer, useState } from "react";
import { createRoot } from "react-dom/client";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { sheetTitle } from "../shared/book.ts";
import { Board } from "./Board.tsx";
import { Dialogs } from "./Dialogs.tsx";
import { Editor } from "./editor.ts";
import { Inspector } from "./Inspector.tsx";
import { Library } from "./Library.tsx";
import { CanvasHeader, Pages, Tool, TopBar } from "./Navigation.tsx";
import "./style.css";

function keyboard(s: Editor, e: KeyboardEvent) {
  if (e.isComposing || e.altKey || s.exporting || s.live) return;
  const key = e.key.toLowerCase();
  const command = e.ctrlKey || e.metaKey;
  if (s.dialog) {
    if (key === "escape") s.show();
    else if (s.dialog === "look" && !s.hold) {
      if (key === " " && !e.repeat) s.show();
      else if (key === "arrowleft" || key === "arrowup") s.stepPhoto(-1);
      else if (key === "arrowright" || key === "arrowdown") s.stepPhoto(1);
      else return;
    } else return;
    e.preventDefault();
    return;
  }
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement
    || e.target instanceof HTMLTextAreaElement) {
    if (key === "escape") e.target.blur();
    return;
  }
  if (command && !s.locked) {
    switch (key) {
      case "n": if (e.shiftKey) s.addSheet(); else void s.open(); break;
      case "o": s.show(e.shiftKey ? "overview" : "projects"); break;
      case "s": s.saveCommand(e.shiftKey); break;
      case "r": s.refresh(); break;
      case "e": s.finishCrop(true); s.show("export"); break;
      case "i": if (!e.shiftKey) return; s.show("dpi"); break;
      case "z": s.history(e.shiftKey); break;
      case "y": s.history(true); break;
      case "d": if (e.shiftKey) s.addSheet(true); else s.duplicate(); break;
      case "a": if (!s.crop) s.select(s.frames.map(f => f.id)); break;
      case "c": s.copy(); break;
      case "x": s.copy(); s.layer("delete"); break;
      case "v": s.paste(); break;
      case "0": s.fit(); break;
      case "1": s.reveal(); break;
      case "[": s.go(s.i - 1); break;
      case "]": s.go(s.i + 1); break;
      case "\\": s.strip = !s.strip; s.render(); break;
      default: return;
    }
  } else if (!command) {
    const step = e.shiftKey ? 1 : 0.1;
    switch (key) {
      case "arrowleft": s.nudge(-step, 0); break;
      case "arrowright": s.nudge(step, 0); break;
      case "arrowup": s.nudge(0, -step); break;
      case "arrowdown": s.nudge(0, step); break;
      case "delete":
      case "backspace":
        if (s.selectedTextId) s.deleteText();
        else s.layer("delete");
        break;
      case "enter":
        if (s.review) void s.endReview(true);
        else if (s.crop) s.finishCrop(true);
        else if (e.target instanceof HTMLButtonElement) return;
        else if (!s.selectedTextId) s.startCrop();
        break;
      case "escape":
        if (s.reading) s.preview();
        else if (s.review) void s.endReview(false);
        else if (s.crop) s.finishCrop(false);
        else if (s.selectedTextId || s.selected.size) s.select([]);
        else if (s.focus) { s.focus = false; s.render(); }
        else s.fit();
        break;
      case " ":
        if (e.repeat) break;
        if (s.hover && s.choices.has(s.hover) && !s.reading) s.look(s.hover);
        else s.preview();
        break;
      case "tab": if (!s.locked) { s.focus = !s.focus; s.render(); } break;
      case "g": s.toggle(e.shiftKey ? "grid" : "guides"); break;
      case "s": s.toggle("snap"); break;
      default: return;
    }
  } else return;
  e.preventDefault();
}

function App() {
  const [, render] = useReducer((n: number) => n + 1, 0);
  const [s] = useState(() => new Editor(render));
  useEffect(() => {
    const key = (e: KeyboardEvent) => keyboard(s, e);
    const width = window.matchMedia("(max-width: 930px)");
    const resize = () => { s.narrow = width.matches; s.render(); };
    const leave = (e: BeforeUnloadEvent) => {
      if (s.dirty || s.saving || s.review || s.crop || s.live || s.liveText || s.textDraft) e.preventDefault();
    };
    s.start();
    width.addEventListener("change", resize);
    window.addEventListener("keydown", key);
    window.addEventListener("beforeunload", leave);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("beforeunload", leave);
      width.removeEventListener("change", resize);
      s.dispose();
    };
  }, [s]);
  useEffect(() => { document.title = `${s.title} · 页间`; }, [s.title]);
  useEffect(() => {
    for (const sheet of s.working.sheets) {
      for (const item of sheet.texts) s.fonts.load(s, item);
    }
  }, [s, s.working.sheets, s.fonts.catalog]);
  const focus = s.focus && !s.review;
  return <div className="app" data-theme={s.theme}>
    <main className={s.reading ? "reading" : ""} inert={!!s.dialog && !s.hold}>
      {!s.reading && !focus && <TopBar s={s} />}
      {!!s.problems.length && <div className="problem" role="alert">{s.problems.join(" · ")}</div>}
      <div className="workbench">
        {!s.reading && !focus && s.showLibrary && !s.review && <Library s={s} />}
        <section className="stage">
          {!s.reading && <CanvasHeader s={s} />}
          <Board s={s} />
          {!s.reading && !focus && !s.review && s.strip && <Pages s={s} />}
          {s.reading && <div className="reading-tools pill">
            <Tool icon={ChevronLeft} label="上一跨页" disabled={!s.i} onClick={() => s.go(s.i - 1)} />
            {sheetTitle(s.book, s.i)}
            <Tool icon={ChevronRight} label="下一跨页" disabled={s.i === s.book.sheets.length - 1} onClick={() => s.go(s.i + 1)} />
            <Tool icon={X} label="退出翻阅" onClick={() => s.preview()} />
          </div>}
        </section>
        {!s.reading && !focus && (s.showInspector || s.review) && <Inspector s={s} />}
      </div>
    </main>
    <Dialogs s={s} />
    {s.toast && <div className="toast" role="status">{s.toast}</div>}
  </div>;
}

createRoot(document.getElementById("root")!).render(<App />);
