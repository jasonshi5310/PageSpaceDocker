import { isSingle, sheetTitle, type Book, type Frame, type Source } from "./book.ts";
import { intersect, page, rect, rendered, type Rect } from "./layout.ts";
import { ratio } from "./library.ts";

export const targets = [150, 200, 240, 300, 350, 600];
const epsilon = 1e-7;
export const decimal = (value: number) => {
  const n = Math.floor((value + epsilon) * 10) / 10;
  return n === 0 && value > 0 ? "<0.1" : String(n);
};

// Both the inspector and the PDF renderer use the same nominal sampling limits.
export function raster(trim: Rect) {
  const scale = Math.min(300 / 25.4, 6000 / Math.max(trim.w, trim.h));
  return {
    w: Math.round(trim.w * scale), h: Math.round(trim.h * scale),
    dpi: scale * 25.4,
    maxSide: (image: Rect) => Math.ceil(Math.min(12000, Math.max(image.w, image.h) * scale)),
  };
}

export function density(frame: Frame, source: Source, trim: Rect) {
  const image = rendered(frame, ratio(source));
  const effective = Math.min(source.width * 25.4 / image.w, source.height * 25.4 / image.h);
  const sampling = raster(trim);
  const fraction = Math.min(1, sampling.maxSide(image) / Math.max(source.width, source.height));
  const proof = Math.min(sampling.dpi, effective * fraction);
  const clipped = intersect(rect(frame.box), image);
  return { effective, proof, visible: clipped && intersect(clipped, trim) };
}

export function advice(frame: Frame, effective: number, target: number) {
  const factor = effective / target;
  if (effective + epsilon >= target) {
    return factor < 1.001 ? "已接近放大上限" : `还可等比放大 ${decimal((factor - 1) * 100)}%`;
  }
  if (frame.zoom > 1 && frame.zoom * factor + epsilon >= 1) {
    return `框内缩放可降至 ${decimal(frame.zoom * factor * 100)}%`;
  }
  return Math.min(...frame.box[1]) * factor < 1
    ? "请换用像素更高的照片" : `图框等比缩至当前的 ${decimal(factor * 100)}%`;
}

export function dpiReport(book: Book, target: number, source: (key: string) => Source | undefined) {
  return book.sheets.flatMap((sheet, i) => {
    const single = isSingle(book, i);
    const trim = page(book.paper, single);
    return sheet.frames.map((frame, j) => {
      const src = source(frame.key);
      const reading = src && density(frame, src, trim);
      const visible = reading ? reading.visible : intersect(rect(frame.box), trim);
      const dpi = visible ? reading : undefined;
      const state = !visible ? "页外" : !dpi ? "未核实"
        : dpi.effective + epsilon < target ? "低于目标"
        : dpi.proof + epsilon < target ? "PDF 受限" : "达标";
      let title = sheetTitle(book, i);
      if (!single && visible) {
        if (visible.x >= book.paper.width - 1e-6) title = `第 ${i * 2 + 1} 页`;
        else if (visible.x + visible.w <= book.paper.width + 1e-6) title = `第 ${i * 2} 页`;
      }
      return { frame, sheet: i, number: j + 1, title, state, dpi, src };
    });
  });
}
