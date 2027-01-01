// esbuild's `binary` loader inlines a .wasm file as bytes (see the build script).
declare module "*.wasm" {
  const bytes: Uint8Array;
  export default bytes;
}
