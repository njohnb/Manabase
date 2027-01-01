import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createWebpCodec } from "../../src/inventory/codec.ts";
import { TILE_H, TILE_W, newSheet, placeTile } from "../../src/inventory/pixels.ts";

const wasm = (path: string) => readFileSync(new URL(`../../node_modules/@jsquash/webp/codec/${path}`, import.meta.url));

/** A red picture with a transparent top-left quarter. */
function picture(width: number, height: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (x < width / 2 && y < height / 2) continue;
    data.set([220, 30, 30, 255], (y * width + x) * 4);
  }
  return { data, width, height };
}

test("a WebP decodes, shrinks into its place on a sheet, and encodes again", async () => {
  const codec = createWebpCodec(wasm("enc/webp_enc_simd.wasm"), wasm("dec/webp_dec.wasm"));
  const source = await codec.decode(await codec.encode(picture(488, 680)));
  assert.deepEqual([source.width, source.height], [488, 680]);
  const sheet = newSheet();
  placeTile(sheet, source, 5);
  const bytes = await codec.encode(sheet);
  assert.equal(Buffer.from(bytes.subarray(8, 12)).toString(), "WEBP");
  const back = await codec.decode(bytes);
  const at = (x: number, y: number) => [...back.data.subarray((y * back.width + x) * 4, (y * back.width + x) * 4 + 4)];
  const [r, g, , a] = at(TILE_W * 1.75, Math.round(TILE_H * 1.75));
  assert.ok(r! > 190 && g! < 70 && a === 255, "the picture is in place 5: second column, second row");
  assert.ok(at(TILE_W + 40, TILE_H + 40)[3]! < 10, "its transparent part stays transparent");
  assert.ok(at(40, 40)[3]! < 10, "other places are untouched");
  const [er, , , ea] = at(Math.round(TILE_W * 1.5) + 3, TILE_H + 60);
  assert.ok(ea! < 128 || er! > 120, "edges do not darken toward transparent black");
});
