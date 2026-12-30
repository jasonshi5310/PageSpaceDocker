import { join } from "node:path";
import sharp from "sharp";
import { SAMPLE, emptySheet, makeFrame, newBook } from "../shared/book.ts";
import { box, page } from "../shared/layout.ts";
import { groupFiles, reconcile } from "../shared/library.ts";
import type { Photos } from "./photos.ts";

// Same four generated assets, EXIF rotation and five layouts as the Apple verification book.
export async function makeSample(dir: string, photos: Photos) {
  const artwork = (w: number, h: number, hue: number) => {
    const hills = ["#688891", "#456874", "#274855", "#182e38"].map((color, i) => {
      const points = Array.from({ length: 81 }, (_, x) => {
        const angle = 5 * x / 80 + i * 1.7 + hue * 5;
        return `${x * w / 80},${h * (0.57 + i * 0.095 - Math.sin(angle) * 0.071 - Math.cos(angle * 2.6) * 0.021)}`;
      }).join(" ");
      return `<polygon points="0,${h} ${points} ${w},${h}" fill="${color}" opacity="${0.55 + i * 0.13}"/>`;
    });
    return sharp(Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="sky" x2="0" y2="1">
        <stop stop-color="${["#316584", "#5b6482", "#805977", "#944753"][Math.round(hue * 3)]}"/>
        <stop offset=".76" stop-color="#f8cf9e"/>
      </linearGradient></defs>
      <rect width="100%" height="100%" fill="url(#sky)"/>
      <circle cx="${w * (0.67 - hue * 0.35)}" cy="${h * 0.37}" r="${Math.min(w, h) * 0.1}" fill="#ffe1be"/>
      ${hills.join("")}</svg>`));
  };
  await artwork(1280, 800, 0).jpeg().toFile(join(dir, "Horizon.jpg"));
  await artwork(720, 960, 1 / 3).rotate(270).withMetadata({ orientation: 6 }).jpeg().toFile(join(dir, "Portrait.JPG"));
  await artwork(720, 960, 2 / 3).tiff().toFile(join(dir, "Column.tiff"));
  await artwork(960, 720, 1).png().toFile(join(dir, "Dusk.png"));
  const b = newBook();
  b.original = SAMPLE;
  b.edited = "";
  b.sheets = Array.from({ length: 5 }, emptySheet);
  b.sheets[0]!.frames = [makeFrame("dusk", [[18, 63], [112, 84]])];
  b.sheets[1]!.frames = [{
    ...makeFrame("horizon", box(page(b.paper, false, "spread", true))),
    zoom: 1.255, focus: [0.6, 0.515],
  }];
  b.sheets[2]!.frames = [
    makeFrame("portrait", box(page(b.paper, false, "left", true))),
    makeFrame("dusk", [[178, 72], [88, 66]]),
  ];
  b.sheets[3]!.frames = [makeFrame("column", [[171, 37], [102, 136]])];
  b.sheets[4]!.frames = [makeFrame("dusk", [[36, 76.5], [76, 57]])];
  b.cursor = 2;
  return reconcile(b, groupFiles(await photos.scan(b))).book;
}
