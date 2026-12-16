// A graph belongs to exactly one procedural mesh and chart layout. A stale
// WASM response cannot silently pair new geometry with old visibility.
export function graphName(w, count) {
  let hash = 2166136261;
  for (const [start, size] of [
    [w.vertices(), count * 32],
    [w.surfels(), w.cell_count() * 48],
  ]) {
    const bytes = new Uint8Array(w.memory.buffer, start, size);
    for (let i = 0; i < size; i++) hash = Math.imul(hash ^ bytes[i], 16777619);
  }
  return 'transfer-' + (hash >>> 0).toString(16) + '.bin';
}
