// Timer replies can arrive in batches. Each reader owns only its position
// in the existing FrameStats ring, with no copying or per-frame allocation.
export function createGpuSampleCursor(stats) {
  const values = stats?.gpu;
  if (!values?.length || !Number.isSafeInteger(stats.j) || !Number.isInteger(stats.epoch))
    return { read() { return 0; }, reset() {} };

  let epoch = stats.epoch, next = stats.j;
  function reset() {
    epoch = stats.epoch;
    next = stats.j;
  }
  function read(eligible = true) {
    if (eligible !== true) { reset(); return 0; }
    const end = stats.j;
    if (epoch !== stats.epoch || end < next) {
      // invalidate() keeps the history for reports. Only consume results
      // from the new epoch, including a batch already received after reset.
      epoch = stats.epoch;
      next = stats.gpuStart ?? end;
    }
    if (next >= end) return 0;
    // A slow reader can miss overwritten values, never repeat them.
    const index = Math.max(next, end - values.length);
    next = index + 1;
    const ms = next === end ? stats.lastGpu : values[index % values.length];
    return ms > 0 && ms < 5000 ? ms : 0;
  }
  return { read, reset };
}
