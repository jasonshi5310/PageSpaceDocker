import {
  EDITS, clamp, emptySheet, isSingle, makeFrame, makeText, moveSheet, newBook, parseBook,
  restoreStep, uuid, type Book, type Frame, type HistoryStep, type Link, type Paper, type TextBox,
} from "../shared/book.ts";
import { dpiReport, targets } from "../shared/dpi.ts";
import {
  align, bounds, changePaper, contains, cropTo, inscribe, moveFrames, page, pan,
  rect, safeRects, type Alignment, type Point, type Rect, type Side,
} from "../shared/layout.ts";
import {
  groupFiles, linkOf, needsAttention, ratio, reconcile, type Catalog, type Choice, type Entry,
} from "../shared/library.ts";
import { request, watch, type Project, type Saved } from "./api.ts";
import { Fonts } from "./fonts.ts";

type Dialog = "projects" | "save" | "original" | "edited" | "versions" | "updates"
  | "overview" | "dpi" | "look" | "export";
type Crop = { original: Frame; draft: Frame; reference: Rect; aspect: string };
type Review = { book: Book; key: string; asset: Entry; refs: { i: number; id: string }[]; index: number };
export type Filter = "全部" | "未使用" | "已用未精修" | "待处理";

function editable(book: Book) {
  return { ...book, paper: { ...book.paper }, sheets: structuredClone(book.sheets) };
}

function timeStamp() {
  return new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
}

export class Editor {
  render: () => void;
  book = newBook();
  fonts = new Fonts();
  private saved = this.book;
  private revision: string | null = null;
  private monitor?: ReturnType<typeof watch>;
  private saveJob?: Promise<boolean>;
  private saveTimer?: number;
  private toastTimer?: number;
  private textTimer?: number;
  private clipboard: Frame[] = [];
  private label = "未命名样书";
  name = "";
  saving = false;
  failed = false;
  scanning = true;
  problems: string[] = [];
  toast = "";
  groups = new Map<string, Entry[]>();
  choices = new Map<string, Choice>();
  updates: { key: string; time: string }[] = [];
  undo: HistoryStep[] = [];
  redo: HistoryStep[] = [];
  selected = new Set<string>();
  selectedTextId?: string;
  live?: Frame[];
  liveText?: TextBox;
  textDraft?: TextBox;
  crop?: Crop;
  review?: Review;
  target = Number(localStorage.getItem("targetDPI"));
  theme = localStorage.getItem("appearance") || "system";
  library = true;
  inspector = true;
  narrow = window.matchMedia("(max-width: 930px)").matches;
  panel: "library" | "inspector" = "library";
  strip = true;
  focus = false;
  reading = false;
  zoom = 1;
  offset = { x: 0, y: 0 };
  canvas = { w: 1, h: 1, fit: 1 };
  alignTarget: Side | "selection" = "spread";
  filter: Filter = "全部";
  search = "";
  dialog?: Dialog;
  photo = "";
  hover = "";
  lookKeys: string[] = [];
  hold = false;
  exporting = false;
  private beforeReading?: { id: string; selected: Set<string>; textId?: string; zoom: number; offset: Point };

  constructor(render: () => void) {
    this.render = render;
    if (!targets.includes(this.target)) this.target = 300;
  }

  get title() { return this.name ? this.name.slice(0, -10) : this.label; }
  get showLibrary() { return this.library && (!this.narrow || this.panel === "library" || !this.inspector); }
  get showInspector() { return this.inspector && (!this.narrow || this.panel === "inspector" || !this.library); }
  togglePanel(side: "library" | "inspector") {
    this[side] = !(side === "library" ? this.showLibrary : this.showInspector);
    if (this[side]) this.panel = side;
    this.render();
  }
  get dirty() { return this.saved !== this.book; }
  get working() { return this.review?.book ?? this.book; }
  get paper() { return this.working.paper; }
  get i() { return this.working.cursor; }
  get sheet() { return this.working.sheets[this.i]!; }
  get single() { return isSingle(this.working, this.i); }
  get frames() {
    if (this.live) return this.live;
    const draft = this.crop?.draft;
    return draft ? this.sheet.frames.map(f => f.id === draft.id ? draft : f) : this.sheet.frames;
  }
  get texts() {
    const draft = this.liveText ?? this.textDraft;
    return draft ? this.sheet.texts.map(item => item.id === draft.id ? draft : item) : this.sheet.texts;
  }
  get selectedText() { return this.texts.find(item => item.id === this.selectedTextId); }
  get frame() { return this.frames.findLast(f => this.selected.has(f.id)); }
  get displayed() {
    if (!this.crop && !this.live && !this.liveText && !this.textDraft) return this.working;
    const sheets = [...this.working.sheets];
    sheets[this.i] = { ...this.sheet, frames: this.frames, texts: this.texts };
    return { ...this.working, sheets };
  }
  get report() { return dpiReport(this.displayed, this.target, key => this.asset(key)?.source); }
  get locked() { return !!this.review || this.reading || this.exporting; }
  asset(key: string) { return this.review?.key === key ? this.review.asset : this.choices.get(key)?.asset; }
  source(key: string) { return this.asset(key)?.source ?? linkOf(this.working, key).current; }
  file(key: string) { return this.source(key)?.stamp.file ?? this.groups.get(key)?.[0]?.stamp.file ?? key; }
  usage(key: string) {
    return this.working.sheets.flatMap((s, i) => s.frames.some(f => f.key === key) ? [i] : []);
  }
  filtered() {
    const used = new Set(this.book.sheets.flatMap(s => s.frames.map(f => f.key)));
    const search = this.search.normalize("NFC").trim().toLowerCase();
    return [...this.choices.keys()].filter(key => {
      if (search && !key.includes(search) && !this.file(key).toLowerCase().includes(search)) return false;
      const choice = this.choices.get(key)!;
      switch (this.filter) {
        case "未使用": return !used.has(key);
        case "已用未精修": return used.has(key) && !choice.current?.stamp.edit;
        case "待处理": return needsAttention(choice.health);
        default: return true;
      }
    }).sort((a, b) => a.localeCompare(b, "zh", { numeric: true }));
  }

  start() {
    void this.fonts.refresh(this);
    const last = localStorage.getItem("lastBook");
    if (last) {
      void request<Project>(`/api/projects/${encodeURIComponent(last)}`).then(p => {
        if (!this.dirty && !this.name && !this.dialog) this.replace(p);
      }).catch(error => {
        this.notify(`未能恢复上次工程：${error.message}`);
        localStorage.removeItem("lastBook");
      }).finally(() => { if (!this.monitor) this.connect(); });
    } else this.connect();
  }
  dispose() {
    this.monitor?.close();
    clearTimeout(this.saveTimer);
    clearTimeout(this.toastTimer);
    clearTimeout(this.textTimer);
  }
  notify(text: string) {
    this.toast = text;
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => { this.toast = ""; this.render(); }, 5000);
    this.render();
  }
  error(error: unknown) {
    this.notify(error instanceof Error ? error.message : String(error));
  }
  show(dialog?: Dialog, key = "") {
    this.dialog = dialog;
    this.photo = key;
    this.hold = false;
    this.render();
  }
  look(key: string, hold = false) {
    if (this.locked || this.dialog) return;
    const list = this.filtered();
    this.lookKeys = list.includes(key) ? list : [key];
    this.show("look", key);
    this.hold = hold;
  }
  stepPhoto(delta: number) {
    const next = this.lookKeys[this.lookKeys.indexOf(this.photo) + delta];
    if (next) this.show("look", next);
  }
  private connect() {
    this.monitor?.close();
    this.problems = [];
    this.groups = new Map();
    this.choices = reconcile(this.book, this.groups).choices;
    this.scanning = true;
    this.monitor = watch(this.book, catalog => this.receive(catalog), () => {
      this.problems = ["素材连接中断，正在重连…"];
      this.scanning = true;
      this.render();
    });
    this.render();
  }
  refresh() {
    this.scanning = true;
    this.monitor?.refresh();
    this.render();
  }
  private receive(catalog: Catalog) {
    this.scanning = false;
    this.problems = catalog.problems;
    this.groups = groupFiles(catalog);
    if (!this.review) this.sync(true);
    this.render();
  }
  private sync(report = false) {
    const next = reconcile(this.book, this.groups);
    this.choices = next.choices;
    if (next.book !== this.book) {
      const untouched = !this.dirty && !this.name;
      this.book = next.book;
      if (untouched) this.saved = this.book;
      else this.schedule();
    }
    if (report && next.updates.length) {
      const time = new Date().toLocaleTimeString();
      this.updates = [...next.updates.map(key => ({ key, time })), ...this.updates].slice(0, 80);
      this.notify(`已更新 ${next.updates.length} 张精修图，保留各处取景。`);
    }
  }
  async chooseFolder(kind: "original" | "edited", path: string) {
    if (this.locked) return;
    this.finishCrop(true);
    const b = this.book;
    let edited = b.edited;
    if (kind === "original" && (!edited || edited === EDITS || edited === b.original + "/精修")) {
      const folders = path ? await request<string[]>(`/api/folders?root=${encodeURIComponent(path)}`) : [];
      edited = !path ? "" : folders.includes("精修") ? path + "/精修" : EDITS;
    }
    this.book = { ...this.book, edited, [kind]: path };
    this.search = "";
    this.filter = "全部";
    this.dialog = undefined;
    this.schedule();
    this.connect();
  }

  private schedule() {
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.save(), 550);
  }
  async save(as?: string): Promise<boolean> {
    while (this.saveJob) await this.saveJob;
    clearTimeout(this.saveTimer);
    if (!as && !this.dirty) return true;
    const snapshot = this.book;
    const name = as || this.name || `样书 ${timeStamp()} ${uuid().slice(0, 6)}`;
    this.saving = true;
    this.render();
    this.saveJob = request<Saved>("/api/projects", {
      name, book: snapshot, revision: as ? null : this.revision,
    }).then(result => {
      this.name = result.name;
      this.revision = result.revision;
      this.saved = snapshot;
      this.failed = false;
      localStorage.setItem("lastBook", this.name);
      if (result.conflict) this.notify("磁盘上的工程已变化，当前编辑已另存为恢复副本。");
      return true;
    }).catch(error => {
      this.failed = true;
      this.error(error);
      return false;
    }).finally(() => {
      this.saving = false;
      this.saveJob = undefined;
      this.render();
    });
    return this.saveJob;
  }
  saveCommand(as = false) {
    if (this.locked) return;
    this.finishCrop(true);
    if (as || !this.name) this.show("save");
    else void this.save();
  }
  async open(project?: Project, label = "未命名样书") {
    if (this.locked) return;
    this.finishCrop(true);
    if (!await this.save() || this.dirty) return;
    this.replace(project ?? { book: newBook(), name: "", revision: null }, label);
  }
  private replace(project: Project, label = "未命名样书") {
    clearTimeout(this.textTimer);
    this.textTimer = undefined;
    this.book = this.saved = parseBook(project.book);
    this.name = project.name;
    this.label = label;
    this.revision = project.revision;
    if (this.name) localStorage.setItem("lastBook", this.name);
    else localStorage.removeItem("lastBook");
    this.undo = [];
    this.redo = [];
    this.clipboard = [];
    this.selected.clear();
    this.selectedTextId = undefined;
    this.live = this.crop = this.review = undefined;
    this.liveText = this.textDraft = undefined;
    this.dialog = undefined;
    this.search = "";
    this.filter = "全部";
    this.updates = [];
    this.panel = "library";
    this.failed = this.focus = this.reading = false;
    this.fit();
    this.connect();
    if (project.detached) this.notify("已打开排版副本，原工程不会被覆盖。请重新连接照片目录。");
  }
  async sample() {
    try {
      const book = await request<Book>("/api/sample");
      await this.open({ book, name: "", revision: null }, "示例样书");
      if (this.sheet.id === book.sheets[book.cursor]?.id) this.select([this.sheet.frames.at(-1)!.id]);
    } catch (error) { this.error(error); }
  }

  private commit(next: Book, changedLink?: string) {
    this.undo.push({ book: this.book, changedLink });
    if (this.undo.length > 100) this.undo.shift();
    this.redo = [];
    this.book = next;
    if (changedLink) this.sync();
    this.schedule();
    this.render();
  }
  edit(action: (draft: Book) => void) {
    if (this.locked || this.crop) return;
    const next = editable(this.book);
    action(next);
    this.commit(next);
  }
  history(forward: boolean) {
    if (this.locked) return;
    this.finishCrop(true);
    const step = (forward ? this.redo : this.undo).pop();
    if (!step) return;
    (forward ? this.undo : this.redo).push({ book: this.book, changedLink: step.changedLink });
    const id = this.sheet.id;
    this.book = restoreStep(this.book, step);
    this.sync();
    if (id !== this.sheet.id) this.fit();
    this.selected = new Set(this.sheet.frames.filter(f => this.selected.has(f.id)).map(f => f.id));
    if (!this.sheet.texts.some(item => item.id === this.selectedTextId)) this.selectedTextId = undefined;
    this.schedule();
    this.render();
  }
  paperChange(value: Partial<Paper>) {
    if (this.locked) return;
    const next = editable(this.book);
    changePaper(next, { ...next.paper, ...value });
    this.commit(next);
  }
  toggle(k: "guides" | "grid" | "snap" | "safe" | "trim" | "seam") {
    const enabled = k === "grid" ? !(this.paper.grid && this.paper.guides) : !this.paper[k];
    this.paperChange(enabled && k !== "snap" ? { guides: true, [k]: enabled } : { [k]: enabled });
  }
  go(i: number) {
    if (!this.book.sheets[i] || this.review || this.exporting) return;
    this.finishCrop(true);
    if (i !== this.i) {
      this.book = { ...this.book, cursor: i };
      this.selected.clear();
      this.selectedTextId = undefined;
      this.fit();
      this.schedule();
    }
    this.show();
  }
  addSheet(copy = false) {
    if (this.locked || (copy && this.single)) return;
    this.finishCrop(true);
    this.edit(b => {
      const sheet = emptySheet();
      if (copy) sheet.frames = this.sheet.frames.map(f => ({ ...f, id: uuid() }));
      if (copy) sheet.texts = this.sheet.texts.map(item => ({ ...item, id: uuid() }));
      b.cursor = Math.min(b.cursor + 1, b.sheets.length - 1);
      b.sheets.splice(b.cursor, 0, sheet);
    });
    this.selected.clear();
    this.selectedTextId = undefined;
    this.fit();
  }
  deleteSheet() {
    if (this.locked || this.single) return;
    this.finishCrop(true);
    this.edit(b => { b.sheets.splice(b.cursor, 1); });
    this.selected.clear();
    this.selectedTextId = undefined;
    this.fit();
  }
  moveSheet(from: number, to: number) {
    if (this.locked || from === to || isSingle(this.book, from) || isSingle(this.book, to)) return;
    this.finishCrop(true);
    this.edit(b => moveSheet(b, from, to));
    this.selected.clear();
    this.selectedTextId = undefined;
    this.fit();
  }
  select(ids: string[]) {
    this.commitTextDraft();
    this.selected = new Set(ids);
    this.selectedTextId = undefined;
    const f = this.frame;
    this.alignTarget = ids.length > 1 ? "selection" : !f || this.single ? "spread"
      : f.box[0][0] + f.box[1][0] / 2 < this.paper.width ? "left" : "right";
    this.render();
  }
  selectText(id: string) {
    if (!this.sheet.texts.some(item => item.id === id)) return;
    if (this.selectedTextId !== id) this.commitTextDraft();
    this.selected.clear();
    this.selectedTextId = id;
    this.panel = "inspector";
    this.inspector = true;
    this.render();
  }
  jump(key: string, i: number) {
    if (this.locked) return;
    this.go(i);
    this.select(this.sheet.frames.filter(f => f.key === key).map(f => f.id));
  }
  add(key: string, point?: Point) {
    if (this.locked || this.crop || (point && !contains(page(this.paper, this.single, "spread", true), point))) return;
    const src = this.asset(key)?.source;
    if (!src) return this.notify("照片尚不可用，请检查文件或指定版本。");
    const right = !this.single && (point ? point.x >= this.paper.width
      : this.frames.length > 0 && this.frames.every(f => f.box[0][0] + f.box[1][0] / 2 <= this.paper.width));
    const safe = safeRects(this.paper, this.single)[right ? 1 : 0]!;
    const w = Math.min(safe.w, safe.h * ratio(src)) * 0.85, h = w / ratio(src);
    const center = point ?? { x: this.paper.width * (right ? 1.5 : 0.5), y: this.paper.height / 2 };
    const f = makeFrame(key, [[center.x - w / 2, center.y - h / 2], [w, h]]);
    this.edit(b => b.sheets[b.cursor]!.frames.push(f));
    this.select([f.id]);
    this.show();
  }
  addText() {
    if (this.locked || this.crop) return;
    this.commitTextDraft();
    const width = 90, height = 20;
    const center = { x: this.paper.width * (this.single ? 0.5 : 1), y: this.paper.height / 2 };
    const offset = this.sheet.texts.length * 5;
    const text = makeText("请输入文字", [
      [center.x - width / 2, center.y - height / 2 + offset], [width, height],
    ]);
    this.edit(b => b.sheets[b.cursor]!.texts.push(text));
    this.selectText(text.id);
  }
  previewText(id: string, patch: Partial<Pick<TextBox, "text">>) {
    const item = this.sheet.texts.find(candidate => candidate.id === id);
    if (!item || this.locked) return;
    this.textDraft = { ...(this.textDraft?.id === id ? this.textDraft : item), ...patch };
    clearTimeout(this.textTimer);
    this.textTimer = window.setTimeout(() => this.commitTextDraft(), 550);
    this.render();
  }
  private commitTextDraft() {
    const draft = this.textDraft;
    if (!draft) return;
    clearTimeout(this.textTimer);
    this.textTimer = undefined;
    this.textDraft = undefined;
    this.edit(b => {
      const sheet = b.sheets[b.cursor]!;
      const index = sheet.texts.findIndex(item => item.id === draft.id);
      if (index >= 0) sheet.texts[index] = draft;
    });
  }
  updateText(id: string, patch: Partial<Omit<TextBox, "id" | "box">>) {
    if (this.locked || this.crop) return;
    const original = this.sheet.texts.find(candidate => candidate.id === id);
    const current = this.textDraft?.id === id ? this.textDraft : original;
    if (!original || !current) return;
    const next = { ...current, ...patch };
    clearTimeout(this.textTimer);
    this.textTimer = undefined;
    this.textDraft = undefined;
    if ((["text", "fontSize", "color", "font", "bold", "italic"] as const).every(key => original[key] === next[key])) {
      this.render();
      return;
    }
    this.edit(b => {
      const sheet = b.sheets[b.cursor]!;
      const index = sheet.texts.findIndex(item => item.id === id);
      if (index >= 0) sheet.texts[index] = next;
    });
  }
  deleteText(id = this.selectedTextId) {
    if (!id || this.locked || this.crop) return;
    if (this.textDraft?.id === id) {
      clearTimeout(this.textTimer);
      this.textTimer = undefined;
      this.textDraft = undefined;
    }
    this.edit(b => {
      b.sheets[b.cursor]!.texts = b.sheets[b.cursor]!.texts.filter(item => item.id !== id);
    });
    if (this.selectedTextId === id) this.selectedTextId = undefined;
    this.render();
  }
  moveTextDraft(item: TextBox, dx: number, dy: number) {
    this.liveText = { ...item, box: [[item.box[0][0] + dx, item.box[0][1] + dy], item.box[1]] };
    this.render();
  }
  finishTextDrag(keep: boolean) {
    const item = this.liveText;
    this.liveText = undefined;
    if (keep && item) this.edit(b => {
      const index = b.sheets[b.cursor]!.texts.findIndex(candidate => candidate.id === item.id);
      if (index >= 0) b.sheets[b.cursor]!.texts[index] = item;
    });
    else this.render();
  }
  changeFrames(action: (frames: Frame[]) => void) {
    if (this.crop) {
      const draft = structuredClone(this.crop.draft);
      action([draft]);
      this.crop.draft = draft;
      this.render();
    } else if (this.selected.size) {
      this.edit(b => action(b.sheets[b.cursor]!.frames.filter(f => this.selected.has(f.id))));
    }
  }
  finishDrag(keep: boolean) {
    const frames = this.live;
    this.live = undefined;
    if (keep && frames) this.edit(b => { b.sheets[b.cursor]!.frames = frames; });
    else this.render();
  }
  nudge(dx: number, dy: number) {
    if (this.selectedTextId && !this.crop) {
      const text = this.sheet.texts.find(item => item.id === this.selectedTextId);
      if (text) this.edit(b => {
        const item = b.sheets[b.cursor]!.texts.find(candidate => candidate.id === text.id)!;
        item.box[0][0] += dx;
        item.box[0][1] += dy;
      });
    } else if (this.reading || this.selected.size === 0) {
      if (dx) this.go(this.i + Math.sign(dx));
    } else if (this.crop) {
      const f = this.crop.draft;
      this.crop.draft = pan(f, ratio(this.source(f.key)), dx, dy);
      this.render();
    } else this.changeFrames(frames => moveFrames(frames, dx, dy));
  }
  align(op: Alignment) {
    const target = this.alignTarget;
    this.changeFrames(frames => align(frames, op, target === "selection" ? undefined : page(this.paper, this.single, target)));
  }
  layer(to: "front" | "back" | "delete") {
    if (!this.selected.size || this.crop || this.locked) return;
    this.edit(b => {
      const sheet = b.sheets[b.cursor]!;
      const a = sheet.frames.filter(f => this.selected.has(f.id));
      const z = sheet.frames.filter(f => !this.selected.has(f.id));
      sheet.frames = to === "front" ? [...z, ...a] : to === "back" ? [...a, ...z] : z;
    });
    if (to === "delete") this.select([]);
  }
  copy() { this.clipboard = this.frames.filter(f => this.selected.has(f.id)); }
  paste() {
    if (!this.clipboard.length || this.crop || this.locked) return;
    const pasted = structuredClone(this.clipboard);
    for (const f of pasted) {
      if (this.frames.some(item => item.id === f.id)) moveFrames([f], 4, 4);
      f.id = uuid();
    }
    this.edit(b => b.sheets[b.cursor]!.frames.push(...pasted));
    this.select(pasted.map(f => f.id));
  }
  duplicate() {
    if (this.selectedTextId) {
      const source = this.sheet.texts.find(item => item.id === this.selectedTextId);
      if (!source) return;
      const copy = {
        ...source, id: uuid(),
        box: [[source.box[0][0] + 4, source.box[0][1] + 4], source.box[1]] as TextBox["box"],
      };
      this.edit(b => b.sheets[b.cursor]!.texts.push(copy));
      this.selectText(copy.id);
    } else if (!this.selected.size) this.addSheet(true);
    else { this.copy(); this.paste(); }
  }

  startCrop() {
    if (!this.frame || this.crop || this.locked) return;
    this.panel = "inspector";
    this.inspector = true;
    this.select([this.frame.id]);
    this.resetCrop();
  }
  resetCrop() {
    const original = this.crop?.original ?? this.frame;
    if (!original) return;
    this.crop = { original, draft: original, reference: rect(original.box), aspect: "自由" };
    this.render();
  }
  aspect(name: string, aspect?: number) {
    if (!this.crop) return;
    if (aspect !== undefined) {
      const r = inscribe(this.crop.reference, aspect);
      if (!r) return this.notify("比例无效或取景范围过小。");
      const f = this.crop.draft;
      this.crop.draft = cropTo(f, r, ratio(this.source(f.key)));
    }
    this.crop.aspect = name;
    this.render();
  }
  finishCrop(keep: boolean) {
    if (!this.crop || this.review) return;
    const { draft, original } = this.crop;
    this.crop = undefined;
    if (keep && draft !== original) {
      this.edit(b => {
        const sheet = b.sheets[b.cursor]!;
        sheet.frames = sheet.frames.map(f => f.id === draft.id ? draft : f);
      });
    }
    this.render();
  }
  pin(key: string, mode: "auto" | "fixed" | Entry) {
    if (this.locked) return;
    this.finishCrop(true);
    const link: Link = { ...linkOf(this.book, key) };
    if (mode === "auto" || mode === "fixed") {
      link.fixedOriginal = mode === "fixed";
      delete link.editChoice;
      if (!link.fixedOriginal) delete link.originalChoice;
    } else {
      link.fixedOriginal = !mode.stamp.edit;
      if (mode.stamp.edit) link.editChoice = mode.stamp.file;
      else link.originalChoice = mode.stamp.file;
    }
    this.commit({ ...this.book, links: { ...this.book.links, [key]: link } }, key);
    this.show();
  }
  beginReview(key: string) {
    const asset = this.choices.get(key)?.candidate;
    if (!asset?.source || this.locked) return;
    this.finishCrop(true);
    const book = editable(this.book);
    book.links = { ...book.links, [key]: { ...linkOf(book, key), current: asset.source } };
    const refs = book.sheets.flatMap((sheet, i) => sheet.frames.filter(f => f.key === key).map(f => ({ i, id: f.id })));
    this.show();
    if (!refs.length) return this.commit(book, key);
    this.review = { book, key, asset, refs, index: 0 };
    this.reviewAt(0);
  }
  private applyReviewCrop() {
    const draft = this.crop?.draft;
    if (draft) this.sheet.frames = this.sheet.frames.map(f => f.id === draft.id ? draft : f);
    this.crop = undefined;
  }
  reviewAt(index: number) {
    const review = this.review, ref = review?.refs[index];
    if (!review || !ref) return;
    this.applyReviewCrop();
    review.index = index;
    review.book.cursor = ref.i;
    this.select([ref.id]);
    this.resetCrop();
    this.fit();
  }
  async endReview(keep: boolean) {
    const review = this.review;
    if (!review) return;
    if (keep) {
      try {
        await request(`/api/verify/${review.asset.id}`);
      } catch (error) {
        keep = false;
        this.error(error);
      }
    }
    if (review !== this.review) return;
    this.applyReviewCrop();
    this.review = undefined;
    this.selected.clear();
    if (keep) this.commit(review.book, review.key);
    else this.sync();
    this.fit();
    this.refresh();
  }

  fit() {
    this.zoom = 1;
    this.offset = { x: 0, y: 0 };
    this.render();
  }
  pan(dx: number, dy: number) {
    const { w, h, fit } = this.canvas;
    const extent = page(this.paper, this.single, "spread", true);
    const limit = (mm: number, pixels: number) => this.zoom <= 1 ? 0 : Math.max(0, (mm * fit * this.zoom - pixels) / 2 + 24);
    const x = limit(extent.w, w), y = limit(extent.h, h);
    this.offset = { x: clamp(this.offset.x + dx, -x, x), y: clamp(this.offset.y + dy, -y, y) };
    this.render();
  }
  zoomAt(factor: number, anchor = { x: 0, y: 0 }) {
    const prior = this.zoom;
    this.zoom = clamp(prior * factor, 0.4, 6);
    const diff = 1 - this.zoom / prior;
    this.pan((anchor.x - this.offset.x) * diff, (anchor.y - this.offset.y) * diff);
  }
  reveal() {
    const frames = this.frames.filter(f => this.selected.has(f.id));
    if (!frames.length) return this.fit();
    const r = bounds(frames), p = page(this.paper, this.single);
    const { w, h, fit } = this.canvas;
    this.zoom = clamp(Math.min((w - 60) / r.w, (h - 60) / r.h) / fit, 1, 6);
    this.offset = { x: 0, y: 0 };
    this.pan(((p.w - r.w) / 2 - r.x) * fit * this.zoom, ((p.h - r.h) / 2 - r.y) * fit * this.zoom);
  }
  preview() {
    if (this.review || this.exporting) return;
    this.finishCrop(true);
    if (this.reading) {
      this.reading = false;
      const prior = this.beforeReading;
      if (prior && prior.id === this.sheet.id) {
        this.selected = prior.selected;
        this.selectedTextId = prior.textId;
        this.zoom = prior.zoom;
        this.offset = prior.offset;
      }
      this.beforeReading = undefined;
    } else {
      this.beforeReading = {
        id: this.sheet.id, selected: this.selected, textId: this.selectedTextId, zoom: this.zoom, offset: this.offset,
      };
      this.selected = new Set();
      this.selectedTextId = undefined;
      this.reading = true;
      this.fit();
    }
    this.render();
  }
}
