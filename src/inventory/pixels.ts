/** RGBA, row by row, not premultiplied. */
export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** One card picture on a sheet, in Scryfall's card proportions (MCP-PRD CAP-07). */
export const TILE_W = 336;
export const TILE_H = 469;
/** A sheet is 4 × 4 pictures. `page.html` in the update-inventory skill relies on all three. */
export const PER_ROW = 4;
export const PER_SHEET = PER_ROW * PER_ROW;

export function newSheet(): Pixels {
  const width = TILE_W * PER_ROW;
  const height = TILE_H * PER_ROW;
  return { data: new Uint8ClampedArray(width * height * 4), width, height };
}

/** Which source pixels, and how much of each, one output pixel covers. */
function coverage(from: number, to: number): Array<Array<[index: number, weight: number]>> {
  const scale = from / to;
  return Array.from({ length: to }, (_, i) => {
    const start = i * scale;
    const end = Math.min(from, start + scale);
    const parts: Array<[number, number]> = [];
    for (let s = Math.floor(start); s < end; s++) parts.push([s, Math.min(s + 1, end) - Math.max(s, start)]);
    return parts;
  });
}

/**
 * Draw `source` whole into place `tile` of `sheet`, scaled by averaging the pixels each output
 * pixel covers. Colors are weighted by opacity, so card corners do not gain a dark fringe.
 */
export function placeTile(sheet: Pixels, source: Pixels, tile: number): void {
  const left = (tile % PER_ROW) * TILE_W;
  const top = Math.floor(tile / PER_ROW) * TILE_H;
  const columns = coverage(source.width, TILE_W);
  const rows = coverage(source.height, TILE_H);
  const src = source.data;
  rows.forEach((ys, y) => {
    let out = ((top + y) * sheet.width + left) * 4;
    for (const xs of columns) {
      let r = 0, g = 0, b = 0, a = 0, area = 0;
      for (const [sy, wy] of ys) {
        for (const [sx, wx] of xs) {
          const at = (sy * source.width + sx) * 4;
          const weight = wy * wx;
          const alpha = src[at + 3]! * weight;
          r += src[at]! * alpha;
          g += src[at + 1]! * alpha;
          b += src[at + 2]! * alpha;
          a += alpha;
          area += weight;
        }
      }
      if (a > 0) {
        sheet.data[out] = r / a;
        sheet.data[out + 1] = g / a;
        sheet.data[out + 2] = b / a;
        sheet.data[out + 3] = a / area;
      }
      out += 4;
    }
  });
}
