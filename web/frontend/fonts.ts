import type { TextBox } from "../shared/book.ts";
import { fontFile, isSystemFont, systemFonts, type FontCatalog } from "../shared/fonts.ts";
import { request } from "./api.ts";
import type { Editor } from "./editor.ts";

type FontStyle = Pick<TextBox, "font" | "bold">;

export class Fonts {
  catalog?: FontCatalog;
  scanning = false;
  private faces = new Map<string, FontFace>();

  async refresh(s: Editor) {
    if (this.scanning) return;
    this.scanning = true;
    s.render();
    try {
      this.catalog = await request<FontCatalog>("/api/fonts");
      for (const [key, face] of this.faces) {
        if (face.status === "error" || (key.startsWith("custom-") && !this.catalog.fonts.some(f => f.id === key))) {
          this.faces.delete(key);
          document.fonts.delete(face);
        }
      }
      if (this.catalog.warnings.length) s.notify(this.catalog.warnings.join(" · "));
    } catch (error) {
      s.error(error);
    } finally {
      this.scanning = false;
      s.render();
    }
  }

  load(s: Editor, item: FontStyle) {
    if (isSystemFont(item.font)) return;
    const key = fontFile(item.font, item.bold);
    if (this.faces.has(key)) return;
    if (key.startsWith("custom-") && !this.catalog?.fonts.some(f => f.id === key)) return;
    const weight = key === item.font ? "regular" : "bold";
    const face = new FontFace(`PageSpace-${key}`, `url(/api/fonts/${item.font}/${weight})`, {
      weight: weight === "bold" ? "700" : "400",
    });
    this.faces.set(key, face);
    void face.load().then(() => {
      if (this.faces.get(key) !== face) return;
      document.fonts.add(face);
      s.render();
    }, () => s.notify("字体预览加载失败，请检查字体文件后点击「刷新字体」。"));
  }

  family(item: FontStyle) {
    if (isSystemFont(item.font)) return systemFonts[item.font].css;
    const face = this.faces.get(fontFile(item.font, item.bold));
    return face?.status === "loaded" ? `${face.family}, sans-serif` : "sans-serif";
  }
}
