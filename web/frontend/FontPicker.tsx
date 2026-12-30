import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { clamp, type TextBox } from "../shared/book.ts";
import { albumFonts, fontSchema, systemFonts, type TextFont } from "../shared/fonts.ts";
import type { Editor } from "./editor.ts";

const samples = { 中文: "夏日海边", 英文: "Summer Days", 日文: "あの夏の写真", 自定义: "写真 · Summer" };
const builtins = [
  ...Object.entries(systemFonts).map(([id, f]) => ({ id: fontSchema.parse(id), label: f.label, group: "中文" as const })),
  ...Object.entries(albumFonts).map(([id, f]) => ({ id: fontSchema.parse(id), label: f.label, group: f.group })),
];

export function FontPicker({ s, item }: { s: Editor; item: TextBox }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const activeRow = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState<TextFont>();
  const { catalog, scanning } = s.fonts;
  const choices = useMemo(() => [
    ...builtins, ...(catalog?.fonts ?? []).map(f => ({ ...f, group: "自定义" as const })),
  ], [catalog]);
  const selected = choices.find(f => f.id === item.font);
  const matches = useMemo(() => {
    const query = search.trim().toLowerCase().replaceAll("-", " ");
    return choices.filter(f => {
      const alias = f.group === "自定义" ? "" : f.id;
      return `${f.group} ${f.label} ${alias}`.toLowerCase().replaceAll("-", " ").includes(query);
    });
  }, [choices, search]);
  const index = Math.max(0, matches.findIndex(f => f.id === cursor));
  const active = matches[index];

  useLayoutEffect(() => {
    if (!open) return;
    const panel = menu.current!;
    const position = (event?: Event) => {
      if (event?.target === list.current) return;
      const rect = trigger.current!.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom, above = rect.top;
      const maxHeight = 380, gap = 6, margin = 8;
      const up = below < maxHeight + gap + margin && above > below;
      panel.style.left = `${clamp(rect.right - panel.offsetWidth, margin, window.innerWidth - panel.offsetWidth - margin)}px`;
      panel.style.top = up ? "auto" : `${rect.bottom + gap}px`;
      panel.style.bottom = up ? `${window.innerHeight - above + gap}px` : "auto";
      panel.style.maxHeight = `${Math.min(maxHeight, (up ? above : below) - gap - margin)}px`;
    };
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    if (index === 0) list.current!.scrollTop = 0;
    else activeRow.current?.scrollIntoView({ block: "nearest" });
  }, [open, index, search]);

  useEffect(() => {
    if (!open) return;
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        s.fonts.load(s, { font: fontSchema.parse(entry.target.getAttribute("data-font")), bold: item.bold });
      }
    }, { root: list.current, rootMargin: "40px 0px" });
    list.current!.querySelectorAll("[data-font]").forEach(row => observer.observe(row));
    return () => observer.disconnect();
  }, [s, open, matches, item.bold]);

  function choose(font: TextFont) {
    menu.current!.hidePopover();
    trigger.current!.focus();
    s.updateText(item.id, { font });
  }

  const preview = (font: TextFont) => ({
    fontFamily: s.fonts.family({ font, bold: item.bold }),
    fontWeight: item.bold ? "bold" : "normal", fontStyle: item.italic ? "italic" : "normal",
  });
  return <>
    <button ref={trigger} className="field font-trigger" aria-label="字体" aria-haspopup="listbox"
      aria-expanded={open} popoverTarget={id} onKeyDown={e => {
        if ([" ", "Enter", "Tab", "ArrowDown", "ArrowUp"].includes(e.key)) e.stopPropagation();
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          menu.current!.showPopover();
        }
      }}>
      <span>字体</span>
      <span className="truncate ml-auto">{selected?.label ?? (scanning ? "正在读取字体…" : "自定义字体缺失")}</span>
      <ChevronDown />
    </button>
    <div ref={menu} id={id} popover="auto" className="font-menu" onToggle={e => {
      setOpen(e.newState === "open");
      setSearch("");
      setCursor(item.font);
    }}>
      {open && <>
        <label className="search-box"><Search size={16} />
          <input autoFocus role="combobox" aria-label="搜索字体" aria-expanded="true" aria-autocomplete="list"
            aria-controls={`${id}-list`} aria-activedescendant={active && `${id}-${active.id}`}
            placeholder="搜索字体、语言或风格" value={search}
            onChange={e => { setSearch(e.target.value); setCursor(undefined); }}
            onKeyDown={e => {
              e.stopPropagation();
              if (e.nativeEvent.isComposing) return;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setCursor(matches[clamp(index + (e.key === "ArrowDown" ? 1 : -1), 0, matches.length - 1)]?.id);
              } else if (e.key === "Enter" && active) {
                e.preventDefault();
                choose(active.id);
              } else if (e.key === "Tab") menu.current!.hidePopover();
            }} />
        </label>
        <div ref={list} role="listbox" id={`${id}-list`} aria-label="字体列表" className="font-list">
          {matches.map((f, i) => <div key={f.id} role="presentation">
            {matches[i - 1]?.group !== f.group && <div className="font-group">{f.group}</div>}
            <div role="option" aria-label={f.label} aria-selected={f.id === item.font} id={`${id}-${f.id}`}
              ref={i === index ? activeRow : undefined} data-font={f.id} data-active={i === index}
              title={f.label} onMouseDown={e => e.preventDefault()} onClick={() => choose(f.id)}>
              {f.id === item.font && <Check size={15} />}
              <span className="truncate">{f.label}</span>
              <span className="font-example" style={preview(f.id)}>{samples[f.group]}</span>
            </div>
          </div>)}
        </div>
        {!matches.length && <p className="muted text-center py-4" role="status">没有匹配的字体</p>}
      </>}
    </div>
    {selected && <div className="font-sample" title="字体预览" style={preview(item.font)}>{samples[selected.group]}</div>}
  </>;
}
