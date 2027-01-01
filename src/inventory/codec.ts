/*! @license WebP codec: @jsquash/webp 1.5.0, Apache License 2.0,
http://www.apache.org/licenses/LICENSE-2.0 — and libwebp, under this license:

Copyright (c) 2010, Google Inc. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

  * Redistributions of source code must retain the above copyright
    notice, this list of conditions and the following disclaimer.

  * Redistributions in binary form must reproduce the above copyright
    notice, this list of conditions and the following disclaimer in
    the documentation and/or other materials provided with the
    distribution.

  * Neither the name of Google nor the names of its contributors may
    be used to endorse or promote products derived from this software
    without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
*/
import decoderFactory from "@jsquash/webp/codec/dec/webp_dec.js";
import encoderFactory from "@jsquash/webp/codec/enc/webp_enc_simd.js";
import { defaultOptions } from "@jsquash/webp/meta.js";
import type { Pixels } from "./pixels.ts";

/** Reads and writes WebP. Injected, so the tool is testable without the codec. */
export interface WebpCodec {
  /** Rejects on bytes that are not a readable WebP image. */
  decode(bytes: Uint8Array): Promise<Pixels>;
  encode(pixels: Pixels): Promise<Uint8Array>;
}

/** Near 290 KB for a full sheet of 16 cards, with rules text still readable. */
const OPTIONS = { ...defaultOptions, quality: 66, alpha_quality: 60, method: 3 };

type Factory = (options: object) => Promise<any>;

function start(factory: unknown, wasm: Uint8Array): Promise<any> {
  return (factory as Factory)({
    noInitialRun: true,
    instantiateWasm(imports: any, done: (instance: unknown) => void) {
      // This project compiles without the DOM library, the only place TypeScript types WebAssembly.
      const { Instance, Module } = (globalThis as any).WebAssembly;
      const instance = new Instance(new Module(wasm), imports);
      done(instance);
      return instance.exports;
    },
  });
}

/**
 * libwebp compiled to WebAssembly, so the server needs no native image library. `wasm` bytes come
 * from the caller: inlined by the build in production, read from disk in tests. Nothing starts
 * until the first picture.
 */
export function createWebpCodec(encoderWasm: Uint8Array, decoderWasm: Uint8Array): WebpCodec {
  let encoder: Promise<any> | undefined;
  let decoder: Promise<any> | undefined;
  return {
    decode: async (bytes) => {
      decoder ??= start(decoderFactory, decoderWasm);
      const image = (await decoder).decode(bytes);
      if (!image) throw new Error("not a readable WebP image");
      return { data: image.data, width: image.width, height: image.height };
    },
    encode: async (pixels) => {
      encoder ??= start(encoderFactory, encoderWasm);
      const bytes = (await encoder).encode(pixels.data, pixels.width, pixels.height, OPTIONS);
      if (!bytes) throw new Error("the image sheet could not be encoded");
      return new Uint8Array(bytes);
    },
  };
}
