/** float32 little-endian <-> base64, bit-exact (PRD §3 R3, AC-15). No Buffer, so it also runs in browsers. */
export function encodeF32(values: ArrayLike<number>): string {
  const view = new DataView(new ArrayBuffer(values.length * 4));
  for (let i = 0; i < values.length; i++) view.setFloat32(i * 4, values[i] ?? 0, true);
  const bytes = new Uint8Array(view.buffer);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function decodeF32(data: string, dim?: number): Float32Array {
  const bin = atob(data);
  if (bin.length % 4 !== 0) throw new Error("base64 payload is not a whole number of float32 values");
  const view = new DataView(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) view.setUint8(i, bin.charCodeAt(i));
  const out = new Float32Array(bin.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
  if (dim !== undefined && out.length !== dim) throw new Error(`expected ${dim} values, got ${out.length}`);
  return out;
}
