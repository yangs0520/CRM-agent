/** float32 little-endian <-> base64, bit-exact (PRD §3 R3, AC-15). */
export function encodeF32(values: ArrayLike<number>): string {
  const buf = Buffer.alloc(values.length * 4);
  for (let i = 0; i < values.length; i++) buf.writeFloatLE(values[i] ?? 0, i * 4);
  return buf.toString("base64");
}

export function decodeF32(data: string, dim?: number): Float32Array {
  const buf = Buffer.from(data, "base64");
  if (buf.length % 4 !== 0) throw new Error("base64 payload is not a whole number of float32 values");
  const out = new Float32Array(buf.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = buf.readFloatLE(i * 4);
  if (dim !== undefined && out.length !== dim) throw new Error(`expected ${dim} values, got ${out.length}`);
  return out;
}
