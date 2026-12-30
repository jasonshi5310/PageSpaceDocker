import { z } from "zod";

export const systemFonts = {
  sans: {
    label: "黑体", bold: true, pdf: "Noto Sans CJK SC",
    css: 'Arial, "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif',
  },
  serif: {
    label: "宋体", bold: true, pdf: "Noto Serif CJK SC",
    css: '"Times New Roman", SimSun, "Songti SC", "Noto Serif CJK SC", serif',
  },
  kai: {
    label: "楷体", bold: false, pdf: "AR PL UKai CN",
    css: 'KaiTi, STKaiti, "Kaiti SC", "AR PL UKai CN", serif',
  },
} as const;

export const albumFonts = {
  "zcool-xiaowei": { group: "中文", label: "站酷小薇 · 标题", bold: false },
  "zcool-qingke-huangyou": { group: "中文", label: "站酷庆科黄油 · 标题", bold: false },
  "ma-shan-zheng": { group: "中文", label: "马善政 · 毛笔", bold: false },
  "long-cang": { group: "中文", label: "龙藏体 · 手写", bold: false },
  "zhi-mang-xing": { group: "中文", label: "志莽行书 · 手写", bold: false },
  "liu-jian-mao-cao": { group: "中文", label: "刘建毛草 · 草书", bold: false },
  "playfair-display": { group: "英文", label: "Playfair Display · 标题", bold: true },
  "cormorant-garamond": { group: "英文", label: "Cormorant Garamond", bold: true },
  "josefin-sans": { group: "英文", label: "Josefin Sans · 标题", bold: true },
  montserrat: { group: "英文", label: "Montserrat · 图注", bold: true },
  lato: { group: "英文", label: "Lato · 正文", bold: true },
  caveat: { group: "英文", label: "Caveat · 手写", bold: true },
  "dancing-script": { group: "英文", label: "Dancing Script · 花体", bold: true },
  sacramento: { group: "英文", label: "Sacramento · 签名", bold: false },
  "shippori-mincho": { group: "日文", label: "しっぽり明朝 · 标题", bold: true },
  "zen-kaku-gothic-new": { group: "日文", label: "Zen 角ゴシック New", bold: true },
  "zen-maru-gothic": { group: "日文", label: "Zen 丸ゴシック", bold: true },
  "klee-one": { group: "日文", label: "Klee One · 手写", bold: false },
  "zen-kurenaido": { group: "日文", label: "Zen Kurenaido · 手写", bold: false },
  yomogi: { group: "日文", label: "Yomogi · 手写", bold: false },
  "yuji-syuku": { group: "日文", label: "Yuji Syuku · 毛笔", bold: false },
} as const;

export const customId = z.string().regex(/^custom-[a-f0-9]{64}$/).brand<"CustomFont">();
const albumId = z.enum(Object.keys(albumFonts) as (keyof typeof albumFonts)[]);
export const fontSchema = z.union([z.enum(["sans", "serif", "kai"]), albumId, customId]);
export type TextFont = z.infer<typeof fontSchema>;
export type FontCatalog = { fonts: { id: TextFont; label: string }[]; warnings: string[] };

export function isSystemFont(id: TextFont): id is keyof typeof systemFonts {
  return Object.hasOwn(systemFonts, id);
}

export function isAlbumFont(id: TextFont): id is keyof typeof albumFonts {
  return Object.hasOwn(albumFonts, id);
}

export function fontFile(id: TextFont, bold: boolean) {
  return bold && isAlbumFont(id) && albumFonts[id].bold ? `${id}-bold` : id;
}
